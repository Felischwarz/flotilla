import fsp from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_RUNTIME } from './runtimes.ts';
import { JOBS_DIR } from './config.ts';
import { runClaude } from './claude.ts';
import { readTail, findTranscript } from './transcript.ts';
import { getRuntimeMap } from './runtime-keys.ts';
import { trackStatuses } from './status-tracker.ts';
import type { Activity, Agent } from '../shared/types.ts';

interface JobState {
  state?: string;
  tempo?: string;
  detail?: string;
  intent?: string;
  sessionId?: string;
  cwd?: string;
  template?: string;
  fan?: { kind?: string; doneAt?: unknown }[];
  inFlight?: { tasks?: unknown; drainableMonitors?: unknown; wake?: { at?: unknown } };
  createdAt?: string;
  updatedAt?: string;
  output?: unknown;
  respawnFlags?: unknown[];
}

interface JobRec {
  id: string;
  state: string | null;
  tempo: string | null;
  detail: string | null;
  intent: string | null;
  sessionId: string | null;
  cwd: string | null;
  template: string | null;
  shells: number;
  inflight: number;
  monitors: number;
  wakeAt: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  output: unknown;
  onBedrock: boolean;
}

interface LiveAgent {
  id?: string;
  sessionId?: string;
  state?: string;
  pid?: number;
  status?: string;
  waitingFor?: string;
  name?: string;
  cwd?: string;
  kind?: string;
  startedAt?: number;
}
interface TailBlock { type?: string; name?: string; text?: string }

interface TailLine {
  type?: string;
  operation?: string;
  isMeta?: boolean;
  timestamp?: string;
  effort?: string;
  message?: { model?: string; content?: TailBlock[] };
}
interface PromptLine {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  timestamp?: string;
  message?: { content?: string | TailBlock[] };
}
type CachedTail = Pick<Agent, 'lastPromptAt' | 'model' | 'effort' | 'activity' | 'waitingFor'>;

const jobStateCache = new Map<string, { mtime: number; size: number; rec: JobRec }>();
async function readJobStates(): Promise<JobRec[]> {
  let entries = [];
  try { entries = await fsp.readdir(JOBS_DIR, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const file = path.join(JOBS_DIR, e.name, 'state.json');
    try {
      const st = await fsp.stat(file);
      const hit = jobStateCache.get(e.name);
      if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) { out.push(hit.rec); continue; }
      const raw = await fsp.readFile(file, 'utf8');
      const d: JobState = JSON.parse(raw);
      const rec: JobRec = {
        id: e.name,
        state: d.state ?? null,
        tempo: d.tempo ?? null,
        detail: d.detail ?? null,
        intent: d.intent ?? null,
        sessionId: d.sessionId ?? null,
        cwd: d.cwd ?? null,
        template: d.template ?? null,

        shells: Array.isArray(d.fan) ? d.fan.filter((f) => f?.kind === 'shell' && !f.doneAt).length : 0,
        inflight: Number(d.inFlight?.tasks) || 0,

        monitors: Number(d.inFlight?.drainableMonitors) || 0,
        wakeAt: Number(d.inFlight?.wake?.at) || null,
        createdAt: d.createdAt ?? null,
        updatedAt: d.updatedAt ?? null,
        output: d.output ?? null,

        onBedrock: Array.isArray(d.respawnFlags) && d.respawnFlags.some((f) => /(^|\/)bedrock-[^/]*\.settings\.json$/.test(String(f))),
      };
      jobStateCache.set(e.name, { mtime: st.mtimeMs, size: st.size, rec });
      out.push(rec);
    } catch {}
  }
  return out;
}

export let agentsCache: { at: number; list: LiveAgent[] } = { at: 0, list: [] };
let agentsRefresh: Promise<void> | null = null;

export function refreshAgents() {
  if (agentsRefresh) return agentsRefresh;
  agentsRefresh = runClaude(['agents', '--json', '--all'], { timeout: 25000 })
    .then((r) => {
      if (r.ok) {
        try {
          const list: LiveAgent[] = JSON.parse(r.stdout);
          if (Array.isArray(list)) agentsCache = { at: Date.now(), list };
        } catch {}
      } else {
        agentsCache.at = Date.now();
      }
    })
    .catch(() => {})
    .finally(() => { agentsRefresh = null; });
  return agentsRefresh;
}
async function readAgentsJson(maxAgeMs = 4000) {
  if (Date.now() - agentsCache.at < maxAgeMs) return agentsCache.list;
  const p = refreshAgents();
  if (agentsCache.at) return agentsCache.list;
  await p;
  return agentsCache.list;
}

function mergeAgents(jobs: JobRec[], live: LiveAgent[]): Agent[] {
  const byId = new Map<string, Agent>();
  const bySession = new Map<string, Agent>();

  for (const j of jobs) {
    const rec: Agent = { ...j, kind: 'background', pid: null, processStatus: null, waitingFor: null, name: null, alive: false, stateLive: false };
    byId.set(j.id, rec);
    if (j.sessionId) bySession.set(j.sessionId, rec);
  }

  for (const s of live) {
    const key = s.id || null;
    let rec = key ? byId.get(key) : null;
    if (!rec && s.sessionId) rec = bySession.get(s.sessionId);
    if (!rec) {
      rec = {
        id: s.id || null,
        sessionId: s.sessionId || null,
        state: s.state ?? null,
        stateLive: Boolean(s.state),
        tempo: null, detail: null, intent: null,
        cwd: s.cwd ?? null, template: null,
        createdAt: s.startedAt ? new Date(s.startedAt).toISOString() : null,
        updatedAt: null, output: null,
        kind: s.kind || 'interactive',
        pid: null, processStatus: null, waitingFor: null, name: null, alive: false,
      };
      if (rec.id) byId.set(rec.id, rec);
      else byId.set('sess:' + (rec.sessionId || Math.random()), rec);
    }
    rec.kind = s.kind || rec.kind;
    rec.pid = s.pid ?? null;
    rec.processStatus = s.status ?? null;
    rec.waitingFor = s.waitingFor ?? null;
    rec.name = s.name ?? rec.name;
    rec.alive = Boolean(s.pid);
    if (s.state) { rec.state = s.state; rec.stateLive = true; }
    if (s.sessionId) rec.sessionId = s.sessionId;
    if (s.cwd) rec.cwd = s.cwd;
    if (s.startedAt) rec.startedAt = s.startedAt;
  }

  const list = [...byId.values()];

  const rank = (a: Agent) => {
    if (a.waitingFor || a.processStatus === 'waiting') return 0;
    if (a.stateLive && a.state === 'blocked' && a.alive) return 0;
    if (a.state === 'working' && a.tempo === 'active') return 1;
    if (a.alive && a.state === 'working') return 2;
    if (a.state === 'failed') return 3;
    if (a.state === 'done') return 4;
    return 5;
  };
  list.sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d) return d;
    const ta = Date.parse(a.updatedAt || a.createdAt || '') || a.startedAt || 0;
    const tb = Date.parse(b.updatedAt || b.createdAt || '') || b.startedAt || 0;
    return tb - ta;
  });
  return list;
}

function activityFromTail(text: string): Activity | null {
  let last: TailLine | null = null, lastAssistantTool: string | null = null, lastSaid: string | null = null, model: string | null = null, effort: string | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d: TailLine; try { d = JSON.parse(line); } catch { continue; }
    if (d.type !== 'assistant' && d.type !== 'user') continue;
    if (d.isMeta) continue;
    last = d;
    if (d.type === 'assistant') {

      if (d.message?.model) model = d.message.model;
      if (d.effort) effort = d.effort;
      const blocks = d.message?.content || [];
      const tools = blocks.filter((b) => b?.type === 'tool_use').map((b) => b.name ?? null);
      lastAssistantTool = tools.length ? tools[tools.length - 1] : null;

      const said = blocks.filter((b) => b?.type === 'text' && b.text?.trim()).map((b) => b.text).pop();
      if (said) lastSaid = said.replace(/\s+/g, ' ').trim().slice(0, 240);
    }
  }
  if (!last) return null;
  const at = last.timestamp ? Date.parse(last.timestamp) : null;

  let kind: Activity['kind'] = 'thinking', tool: string | null = null;
  if (last.type === 'assistant') {
    const blocks = last.message?.content || [];
    if (blocks.some((b) => b?.type === 'tool_use')) { kind = 'tool'; tool = lastAssistantTool; }
    else if (blocks.some((b) => b?.type === 'thinking')) kind = 'thinking';
    else kind = 'writing';
  } else {

    kind = 'thinking';
    tool = lastAssistantTool;
  }
  return { kind, tool, at, said: lastSaid, model, effort };
}

function lastPromptIn(text: string): number | null {
  let at: number | null = null;
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"user"')) continue;
    let d: PromptLine; try { d = JSON.parse(line); } catch { continue; }
    if (d.type !== 'user' || d.isMeta || d.isSidechain) continue;
    const c = d.message?.content;
    let real = false;
    if (typeof c === 'string') real = c.trim().length > 0;
    else if (Array.isArray(c)) real = c.some((b) => b?.type === 'text' && b.text?.trim()) && !c.some((b) => b?.type === 'tool_result');
    if (real && d.timestamp) at = Date.parse(d.timestamp) || at;
  }
  return at;
}

const cfgSeen = new Map<string, { model?: string | null; effort?: string | null }>();

const promptCache = new Map<string, { at: number | null; retryAt?: number; scanned?: number }>();
const PROMPT_WINDOW = 6 * 1024 * 1024;

async function findLastPrompt(file: string, sessionId: string, size: number) {
  const hit = promptCache.get(sessionId);
  if (hit && (hit.at !== null || Date.now() < (hit.retryAt ?? 0))) return hit.at;

  const { text } = await readTail(file, PROMPT_WINDOW);
  const at = lastPromptIn(text);

  promptCache.set(sessionId, { at, retryAt: Date.now() + (at === null && size > PROMPT_WINDOW ? 60000 : 3600000) });
  return at;
}

const tailCache = new Map<string, { key: string; data: CachedTail }>();

const TAIL_POOL = 8;

const STALL_MS = 3 * 60 * 1000;
function stalledSince(text: string): number | null {
  let pending: number | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d: TailLine; try { d = JSON.parse(line); } catch { continue; }
    if (d.type === 'queue-operation') {
      pending = d.operation === 'enqueue' ? (Date.parse(d.timestamp ?? '') || null) : null;
    } else if (d.type === 'assistant' || d.type === 'user') pending = null;
  }
  return pending;
}
async function forEachPooled<T>(items: T[], limit: number, fn: (it: T) => Promise<void>) {
  let i = 0;
  const worker = async () => { while (i < items.length) { const it = items[i++]; try { await fn(it); } catch {} } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
async function enrichLive(list: Agent[]) {
  await forEachPooled(list, TAIL_POOL, async (a) => {
    if (!a.sessionId) return;
    const file = await findTranscript(a.sessionId);
    if (!file) return;
    let st;
    try {
      st = await fsp.stat(file);
      a.tsize = st.size;
      a.tmtime = st.mtimeMs;
    } catch { return; }

    const busy = a.alive && (a.state === 'working' || a.processStatus === 'busy');

    const key = `${st.mtimeMs}:${st.size}:${busy ? 1 : 0}`;
    const hit = tailCache.get(a.sessionId);
    if (hit && hit.key === key) {
      Object.assign(a, Object.fromEntries(Object.entries(hit.data).filter(([, v]) => v !== undefined)));
      return;
    }
    try { a.lastPromptAt = await findLastPrompt(file, a.sessionId, a.tsize); } catch {}
    const sid = a.sessionId;
    const keep = () => tailCache.set(sid, { key, data: {
      lastPromptAt: a.lastPromptAt, model: a.model, effort: a.effort, activity: a.activity,
      waitingFor: a.waitingFor,
    } });
    try {
      const { text } = await readTail(file, busy ? 64 * 1024 : 24 * 1024);
      const act = activityFromTail(text);
      const seen = cfgSeen.get(a.sessionId) || {};
      if (act?.model) seen.model = act.model;
      if (act?.effort) seen.effort = act.effort;
      if (seen.model || seen.effort) cfgSeen.set(a.sessionId, seen);
      a.model = seen.model || null;
      a.effort = seen.effort || null;
      if (!a.waitingFor && a.alive && a.processStatus === 'idle' && a.state === 'working') {
        const since = stalledSince(text);
        if (since && Date.now() - since > STALL_MS) {
          a.waitingFor = 'stalled: a background result arrived but never woke it. Reply to nudge it.';
        }
      }
      if (!busy) { keep(); return; }
      if (act) a.activity = act;

      const fresh = lastPromptIn(text);
      if (fresh && (!a.lastPromptAt || fresh > a.lastPromptAt)) {
        a.lastPromptAt = fresh;
        promptCache.set(a.sessionId, { at: fresh, scanned: a.tsize });
      }
      keep();
    } catch {}
  });
  return list;
}

let snapInFlight: Promise<Agent[]> | null = null;
export function snapshot(): Promise<Agent[]> {
  if (snapInFlight) return snapInFlight;
  snapInFlight = buildSnapshot().finally(() => { snapInFlight = null; });
  return snapInFlight;
}
async function buildSnapshot() {
  const [jobs, live] = await Promise.all([readJobStates(), readAgentsJson()]);
  const list = await trackStatuses(await enrichLive(mergeAgents(jobs, live)));

  const map: Record<string, string> = await getRuntimeMap();
  for (const a of list) a.runtime = (a.id && map[a.id]) || (a.onBedrock ? 'bedrock' : DEFAULT_RUNTIME);
  return list;
}
