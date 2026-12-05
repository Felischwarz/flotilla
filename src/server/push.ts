import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Agent, Lane } from '../shared/types.ts';

interface PushConfig {
  enabled: boolean; server: string; topic: string; token: string;
  lanes: Partial<Record<Lane, boolean>>; replies: boolean; detail: boolean; quietMs: number;
}
interface PushPatch {
  enabled?: unknown; server?: unknown; topic?: unknown; token?: unknown;
  replies?: unknown; detail?: unknown; lanes?: Partial<Record<Lane, unknown>>;
}
interface NtfyAction { action: 'http'; label: string; method: 'POST'; url: string; headers: Record<string, string>; body: string; clear: boolean }
interface PublishBody { title: string; message: string; priority: number; tags: string[]; actions?: NtfyAction[] }
interface NtfyMessage { event?: string; id?: string; title?: string; message?: unknown }
interface RouteResult { ok?: boolean; name?: string; error?: string }
type Route = (id: string, text: string) => Promise<RouteResult>;
interface Sub { alive: boolean; stop: (() => void) | null; lastError: string | null; lastIn: { at: number; id: string; text: string } | null; gen: number }

const DEFAULTS: PushConfig = {
  enabled: false,
  server: 'https://ntfy.sh',
  topic: '',
  token: '',                                    // ntfy access token (tk_…), optional
  lanes: { done: true, failed: true, needs: true },
  replies: false,                               // inbound: OFF until you say so
  detail: false,                                // false = pointer only (see above)
  quietMs: 20000,                               // per agent+lane, kills the double-fire
};

let FILE = '';
let cfg: PushConfig | null = null;

export function initPush(dataDir: string) { FILE = path.join(dataDir, 'push.json'); }

async function load() {
  if (cfg) return cfg;
  let saved: Partial<PushConfig> = {};
  try { saved = JSON.parse(await fsp.readFile(FILE, 'utf8')); } catch {}
  cfg = { ...DEFAULTS, ...saved, lanes: { ...DEFAULTS.lanes, ...(saved.lanes || {}) } };
  return cfg;
}

async function save() {
  const tmp = FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fsp.rename(tmp, FILE);
  await fsp.chmod(FILE, 0o600).catch(() => {});
}

export async function pushState() {
  const c = await load();
  return {
    enabled: c.enabled, server: c.server, topic: c.topic, hasToken: Boolean(c.token),
    lanes: c.lanes, replies: c.replies, detail: c.detail,
    subscribed: SUB.alive, lastError: SUB.lastError, lastIn: SUB.lastIn, sent: STATS.sent,
  };
}

export async function setPush(patch: PushPatch) {
  const c = await load();
  if (typeof patch.enabled === 'boolean') c.enabled = patch.enabled;
  if (typeof patch.server === 'string' && patch.server.trim()) c.server = patch.server.trim().replace(/\/+$/, '');
  if (typeof patch.topic === 'string') c.topic = patch.topic.trim().replace(/[^\w\-.]/g, '');
  if (typeof patch.token === 'string') c.token = patch.token.trim();
  if (typeof patch.replies === 'boolean') c.replies = patch.replies;
  if (typeof patch.detail === 'boolean') c.detail = patch.detail;
  if (patch.lanes) for (const k of ['done', 'failed', 'needs'] satisfies Lane[]) if (typeof patch.lanes[k] === 'boolean') c.lanes[k] = patch.lanes[k] as boolean;
  await save();
  syncSubscription();
  return pushState();
}

export function suggestTopic() {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.randomBytes(20);
  return 'flotilla-' + [...b].map((x) => a[x & 31]).join('');
}

const STATS = { sent: 0 };
const OWN = new Set<string>();

function auth(c: PushConfig): Record<string, string> { return c.token ? { authorization: 'Bearer ' + c.token } : {}; }

function errorText(e: unknown): string {
  const message = typeof e === 'object' && e && 'message' in e ? e.message : undefined;
  return String(message || e);
}

async function publish(c: PushConfig, body: PublishBody) {
  const res = await fetch(`${c.server}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...auth(c) },
    body: JSON.stringify({ topic: c.topic, ...body }),
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(`ntfy ${res.status}: ${txt.slice(0, 200)}`);
  let id: string | null = null;
  try { id = JSON.parse(txt).id || null; } catch {}
  if (id) { OWN.add(id); if (OWN.size > 400) OWN.delete(OWN.values().next().value!); }
  STATS.sent++;
  return id;
}

const LANE_WORD: Partial<Record<Lane, string>> = { done: 'done', failed: 'failed', needs: 'needs you' };
const LANE_TAG: Partial<Record<Lane, string>> = { done: 'white_check_mark', failed: 'x', needs: 'raising_hand' };
const LANE_PRIO: Partial<Record<Lane, number>> = { done: 3, failed: 4, needs: 4 };

const lastFire = new Map<string, number>();
export let LAST_TARGET: string | null = null;

export async function notifyLane(agent: Agent, lane: Lane, { detailLine = '' }: { detailLine?: string } = {}) {
  const c = await load();
  if (!c.enabled || !c.topic || !c.lanes[lane]) return;

  const key = agent.id || ('sess:' + agent.sessionId);
  const gate = `${key}|${lane}`;
  const now = Date.now();
  if (now - (lastFire.get(gate) || 0) < c.quietMs) return;
  lastFire.set(gate, now);

  const name = String(agent.name || agent.id || 'agent').slice(0, 60);
  const folder = agent.cwd ? path.basename(agent.cwd) : '';
  const id = agent.id || '';
  LAST_TARGET = id || null;

  const lines = [folder && `📁 ${folder}`, id && `#${id}`].filter(Boolean);
  if (c.detail && detailLine) lines.push('', detailLine.slice(0, 300));

  const actions: NtfyAction[] = [];
  if (c.replies && id) {

    const say = (label: string, text: string): NtfyAction => ({
      action: 'http', label, method: 'POST', url: `${c.server}/${c.topic}`,
      headers: { ...(c.token ? { Authorization: 'Bearer ' + c.token } : {}) },
      body: `#${id} ${text}`, clear: true,
    });
    if (lane === 'needs') actions.push(say('Yes', 'yes'), say('Continue', 'continue'));
    else actions.push(say('Continue', 'continue'));
  }

  try {
    await publish(c, {
      title: `${name} — ${LANE_WORD[lane] || lane}`,
      message: lines.join('\n') || name,
      tags: [LANE_TAG[lane] || 'satellite'],
      priority: LANE_PRIO[lane] || 3,
      actions: actions.length ? actions : undefined,
    });
  } catch (e) { SUB.lastError = errorText(e); }
}

export async function notifyPlain(title: string, message: string, { priority = 3 }: { priority?: number } = {}) {
  const c = await load();
  if (!c.enabled || !c.topic) throw new Error('Push is off or no topic is set');
  return publish(c, { title, message, priority, tags: ['satellite'] });
}

const SUB: Sub = { alive: false, stop: null, lastError: null, lastIn: null, gen: 0 };
let ROUTE: Route | null = null;

const ADDRESSED = /^\s*#?([0-9a-f]{6,16})\b[:,]?\s*([\s\S]*)$/i;

let lastAccept = 0;

async function handleIncoming(m: NtfyMessage) {
  const c = await load();
  if (!c.replies || !ROUTE) return;
  if (m.event !== 'message') return;

  if (m.title) return;
  if (m.id && OWN.has(m.id)) return;
  const text = String(m.message || '').trim();
  if (!text) return;

  const now = Date.now();
  if (now - lastAccept < 3000) return;
  lastAccept = now;

  let id: string | null = null, body = text;
  const m2 = ADDRESSED.exec(text);
  if (m2 && m2[2].trim()) { id = m2[1].toLowerCase(); body = m2[2].trim(); }
  else id = LAST_TARGET;
  if (!id) { await notifyPlain('flotilla', 'No target — write `#<id> text`').catch(() => {}); return; }

  SUB.lastIn = { at: now, id, text: body.slice(0, 80) };
  try {
    const r = await ROUTE(id, body);
    await notifyPlain('→ ' + (r?.name || id), r?.ok ? 'sent' : 'NOT sent: ' + (r?.error || 'unknown'),
      { priority: r?.ok ? 2 : 4 }).catch(() => {});
  } catch (e) {
    SUB.lastError = errorText(e);
    await notifyPlain('→ ' + id, 'NOT sent: ' + SUB.lastError, { priority: 4 }).catch(() => {});
  }
}

async function subscribeLoop(gen: number) {
  let wait = 1000;
  while (gen === SUB.gen) {
    const c = await load();
    if (!c.enabled || !c.replies || !c.topic) { SUB.alive = false; return; }
    const ctl = new AbortController();
    SUB.stop = () => ctl.abort();
    try {

      const res = await fetch(`${c.server}/${c.topic}/json?since=${Math.floor(Date.now() / 1000)}`,
        { headers: { ...auth(c) }, signal: ctl.signal });
      if (!res.ok) throw new Error(`ntfy ${res.status}`);
      SUB.alive = true; SUB.lastError = null; wait = 1000;
      const reader = res.body?.getReader();
      if (!reader) throw new Error('no response body');
      const dec = new TextDecoder();
      let buf = '';
      while (gen === SUB.gen) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line) continue;
          try { await handleIncoming(JSON.parse(line)); } catch {}
        }
      }
    } catch (e) {
      if (gen !== SUB.gen) return;
      SUB.lastError = errorText(e);
    }
    SUB.alive = false;
    if (gen !== SUB.gen) return;
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(wait * 2, 60000);
  }
}

function syncSubscription() {
  SUB.gen++;

  SUB.alive = false;
  try { SUB.stop?.(); } catch {}
  SUB.stop = null;
  const gen = SUB.gen;
  load().then((c) => { if (c.enabled && c.replies && c.topic) subscribeLoop(gen); });
}

export function startPush(dataDir: string, route: Route) {
  initPush(dataDir);
  ROUTE = route;
  syncSubscription();
}
