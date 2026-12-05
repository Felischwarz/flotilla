import fsp from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_RUNTIME } from './runtimes.ts';
import { JOBS_DIR } from './config.ts';
import { runClaude } from './claude.ts';
import { readTail, findTranscript } from './transcript.ts';
import { getRuntimeMap } from './runtime-keys.ts';
import { trackLanes } from './lane-tracker.ts';
import type { Activity, Agent } from '../shared/types.ts';

/** The fields of state.json this file reads. */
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
/** One background job, projected from its state.json. */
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
/** One row of `claude agents --json`. */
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
/** A transcript line, as the activity and stall readers look at it. */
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

// ---------------------------------------------------------------------------
// READ SIDE — Claude Code's own files are the only source of truth.
// ---------------------------------------------------------------------------

/* Keyed on the file's own mtime: the parse is a pure function of the bytes, so
   an unchanged file cannot produce a different record. Measured: 272 agents were
   read and parsed in full every 1.5 seconds, of which a handful had actually
   moved. */
const jobStateCache = new Map<string, { mtime: number; size: number; rec: JobRec }>();   // id -> { mtime, size, rec }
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
        /* `state: done` with shells still polling in the background is the whole
           reason an agent looked "running" after it had finished. Claude Code
           says so itself in its footer ("2 shells still running"); it was in
           state.json all along and this projection dropped it. */
        /* Only the OPEN ones: a finished shell stays in `fan` with a `doneAt`
           (measured 2026-09-23: 8 of 10 finished agents carried one), and
           counting it put "1 shell running" on agents whose shells had ended
           days ago — and would have kept every one of them from auto-stopping. */
        shells: Array.isArray(d.fan) ? d.fan.filter((f) => f?.kind === 'shell' && !f.doneAt).length : 0,
        inflight: Number(d.inFlight?.tasks) || 0,
        /* Of those tasks, the passive ones: an artifact watch waits for comments
           indefinitely and is not work in progress. */
        monitors: Number(d.inFlight?.drainableMonitors) || 0,
        wakeAt: Number(d.inFlight?.wake?.at) || null,   // a ScheduleWakeup the agent set for itself
        createdAt: d.createdAt ?? null,
        updatedAt: d.updatedAt ?? null,
        output: d.output ?? null,
        /* The settings file an agent respawns with names its runtime. It is
           the fallback for agents agent-runtimes.json never heard of (started
           by hand with --settings, or before the map existed), and the budget
           must not miss one of those. */
        onBedrock: Array.isArray(d.respawnFlags) && d.respawnFlags.some((f) => /(^|\/)bedrock-[^/]*\.settings\.json$/.test(String(f))),
      };
      jobStateCache.set(e.name, { mtime: st.mtimeMs, size: st.size, rec });
      out.push(rec);
    } catch {}
  }
  return out;
}

// `claude agents --json` is authoritative for "is the process alive, is it
// waiting on me". It costs ~0.3s, so it is refreshed on a slower beat than the
// state files, which are free to read.
export let agentsCache: { at: number; list: LiveAgent[] } = { at: 0, list: [] };
let agentsRefresh: Promise<void> | null = null;
/* STALE WHILE REVALIDATE. Spawning `claude agents --json` costs ~0.3s on an idle
   machine — and 25 SECONDS on a loaded one, which is exactly when the dashboard
   is needed most. Measured with eight agents running: `/api/agents` did not
   answer inside 25s and `/api/ui-state` took 3.6s, because every request queued
   behind the same spawn. Nobody waits for it any more: the answer we already
   have goes out immediately and the refresh lands in the background. Only the
   very first call, when there is nothing at all to serve, still waits. */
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
        agentsCache.at = Date.now();       // don't hammer a failing CLI
      }
    })
    .catch(() => {})
    .finally(() => { agentsRefresh = null; });
  return agentsRefresh;
}
async function readAgentsJson(maxAgeMs = 4000) {
  if (Date.now() - agentsCache.at < maxAgeMs) return agentsCache.list;
  const p = refreshAgents();
  if (agentsCache.at) return agentsCache.list;   // stale is infinitely better than late
  await p;
  return agentsCache.list;
}

function mergeAgents(jobs: JobRec[], live: LiveAgent[]): Agent[] {
  const byId = new Map<string, Agent>();
  const bySession = new Map<string, Agent>();

  for (const j of jobs) {
    const rec: Agent = { ...j, kind: 'background', pid: null, status: null, waitingFor: null, name: null, alive: false, stateLive: false };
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
        pid: null, status: null, waitingFor: null, name: null, alive: false,
      };
      if (rec.id) byId.set(rec.id, rec);
      else byId.set('sess:' + (rec.sessionId || Math.random()), rec);
    }
    rec.kind = s.kind || rec.kind;
    rec.pid = s.pid ?? null;
    rec.status = s.status ?? null;
    rec.waitingFor = s.waitingFor ?? null;
    rec.name = s.name ?? rec.name;
    rec.alive = Boolean(s.pid);
    if (s.state) { rec.state = s.state; rec.stateLive = true; }
    if (s.sessionId) rec.sessionId = s.sessionId;
    if (s.cwd) rec.cwd = s.cwd;
    if (s.startedAt) rec.startedAt = s.startedAt;
  }

  const list = [...byId.values()];
  // Rank by what a human actually wants to see first: things that need me,
  // then things that are running, then everything else by recency.
  const rank = (a: Agent) => {
    if (a.waitingFor || a.status === 'waiting') return 0;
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
    const ta = Date.parse(String(a.updatedAt || a.createdAt || 0)) || a.startedAt || 0;
    const tb = Date.parse(String(b.updatedAt || b.createdAt || 0)) || b.startedAt || 0;
    return tb - ta;
  });
  return list;
}

/**
 * The live pulse is NOT state.json. Measured: a working agent's state.json can
 * sit unchanged for minutes while the agent is busy, because `detail` is only
 * re-summarised occasionally. The transcript file, meanwhile, grows every few
 * seconds and its tail says exactly what is happening right now.
 *
 * So liveness is read from the transcript: its size is the heartbeat, and its
 * last event is the activity.
 */
function activityFromTail(text: string): Activity | null {
  let last: TailLine | null = null, lastAssistantTool: string | null = null, lastSaid: string | null = null, model: string | null = null, effort: string | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d: TailLine; try { d = JSON.parse(line); } catch { continue; }
    if (d.type !== 'assistant' && d.type !== 'user') continue;
    if (d.isMeta) continue;
    last = d;
    if (d.type === 'assistant') {
      // read from Claude Code's own record, so the pane shows what is really in
      // effect rather than what the UI last asked for
      if (d.message?.model) model = d.message.model;
      if (d.effort) effort = d.effort;
      const blocks = d.message?.content || [];
      const tools = blocks.filter((b) => b?.type === 'tool_use').map((b) => b.name ?? null);
      lastAssistantTool = tools.length ? tools[tools.length - 1] : null;
      // The brief asks the overview to show the last real output, so you can
      // tell "still moving" from "wedged" without opening the agent.
      const said = blocks.filter((b) => b?.type === 'text' && b.text?.trim()).map((b) => b.text).pop();
      if (said) lastSaid = said.replace(/\s+/g, ' ').trim().slice(0, 240);
    }
  }
  if (!last) return null;
  const at = last.timestamp ? Date.parse(last.timestamp) : null;

  // What the agent is doing follows from which side spoke last.
  let kind: Activity['kind'] = 'thinking', tool: string | null = null;
  if (last.type === 'assistant') {
    const blocks = last.message?.content || [];
    if (blocks.some((b) => b?.type === 'tool_use')) { kind = 'tool'; tool = lastAssistantTool; }
    else if (blocks.some((b) => b?.type === 'thinking')) kind = 'thinking';
    else kind = 'writing';
  } else {
    // a tool result just came back — the model is about to think again
    kind = 'thinking';
    tool = lastAssistantTool;
  }
  return { kind, tool, at, said: lastSaid, model, effort };
}

/**
 * When did a human last prompt this agent?
 *
 * Needed because "last change" reorders the working list constantly — every
 * tool call moves a row. "Last input" only moves when YOU do something, which
 * is the order that stays put while you read it.
 *
 * A real prompt is a `user` line that is NOT a tool result, not meta, and not
 * a subagent's turn.
 */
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

/* Model and effort, once seen, stay known. The tail we read for a resting
   agent is short and may contain no assistant message at all — without this the
   value would flicker back to "unknown" and the dropdown would fall back to its
   first option, which looks like a fact and is not one. */
const cfgSeen = new Map<string, { model?: string | null; effort?: string | null }>(); // sessionId -> { model, effort }

const promptCache = new Map<string, { at: number | null; retryAt?: number; scanned?: number }>(); // sessionId -> { at, retryAt }
const PROMPT_WINDOW = 6 * 1024 * 1024;

/**
 * The deep scan runs ONCE per session, never on a size change: a working
 * agent's transcript grows every few seconds, so re-scanning on growth would
 * mean re-reading 6 MB on every tick. New prompts arrive through the 64 KB
 * tail that enrichLive already reads.
 */
async function findLastPrompt(file: string, sessionId: string, size: number) {
  const hit = promptCache.get(sessionId);
  if (hit && (hit.at !== null || Date.now() < (hit.retryAt ?? 0))) return hit.at;
  // One bounded window, read whole — chunked backwards reading would drop the
  // line straddling each chunk boundary and silently report an older prompt.
  const { text } = await readTail(file, PROMPT_WINDOW);
  const at = lastPromptIn(text);
  // Nothing found inside the window on a file bigger than it: the prompt is
  // further back than we look. Retry rarely instead of caching a wrong null.
  promptCache.set(sessionId, { at, retryAt: Date.now() + (at === null && size > PROMPT_WINDOW ? 60000 : 3600000) });
  return at;
}

/* THE ONE THAT MATTERED. Everything below is derived from the bytes of one
   file, so an unchanged file cannot yield a different answer — the whole block
   is memoised on (mtime, size, busy).

   Measured before: every 1.5 seconds the server read and parsed the tail of
   EVERY transcript — 272 agents × 24–64 KB ≈ 6.5 MB read and regex-scanned per
   tick, about 4 MB/s, forever, whether or not anything had moved. With eight
   agents actually running, eight files change per tick and the other 264 reads
   were pure waste. On an idle machine it kept up; at load 62 the event loop
   never caught up and the page went with it. */
const tailCache = new Map<string, { key: string; data: CachedTail }>();   // sessionId -> { key, data }

/* A FEW AT A TIME, never all at once. On a cold start every agent's caches are
   empty, so every one of them reads up to PROMPT_WINDOW (6 MB) of transcript —
   and `Promise.all` did that for ALL of them in the same tick. Measured
   2026-09-01: 519 agents, 76 transcripts over 8 MB, one of 180 MB; each read is
   a 6 MB buffer plus its UTF-16 string plus the split lines, ≈30 MB apiece,
   all alive together → 4 GB heap → "Reached heap limit" 115 s after boot, on
   two restarts in a row. The 2.5-day-old server only survived because it had
   booted when the fleet was half the size. The fix is a pool, not a bigger heap:
   8 in flight is ~240 MB peak, and the warm path (cache hit, one stat) is not
   slower for it. */
const TAIL_POOL = 8;

/* A STALLED AGENT LOOKS LIKE A RESTING ONE, AND IT IS NOT.
   Observed in practice: an agent's turn ended by announcing its next step,
   its Monitor finished two minutes later and the notification was
   written to the transcript as a queue-operation `enqueue` - and never
   dequeued. The process stayed alive, the daemon said status:idle and
   state:working, and the lane rule filed that as Ready. No summary ever came,
   because nothing would ever wake it again. The tell is in the transcript: an
   enqueue that nothing came after. Returns its time, or null. */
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

    // Reading the tail is only worth it for agents that are actually moving —
    // except that model/effort should be visible on a resting agent too, and
    // those come from the same read.
    const busy = a.alive && (a.state === 'working' || a.status === 'busy');
    /* `busy` is part of the key, not just the file: it decides how much of the
       tail is read and whether `activity` is derived at all, and it can flip
       without the file moving (the daemon's status changes on its own). */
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
      if (!a.waitingFor && a.alive && a.status === 'idle' && a.state === 'working') {
        const since = stalledSince(text);
        if (since && Date.now() - since > STALL_MS) {
          a.waitingFor = 'stalled: a background result arrived but never woke it. Reply to nudge it.';
        }
      }
      if (!busy) { keep(); return; }
      if (act) a.activity = act;
      // A prompt that arrived since the deep scan shows up here for free.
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

/* ONE SNAPSHOT AT A TIME, SHARED BY EVERYONE WHO ASKS.

   Six call sites want the fleet, and one of them is a 1.5-second interval that
   does not wait for the previous one to come back. While the caches are warm
   that is free — a snapshot costs a few milliseconds. Cold it is not: every
   transcript has to be found and scanned once, which on this fleet is hundreds
   of files and gigabytes, and the caches only fill when a scan FINISHES. So a
   cold start with a browser attached stacked a fresh full scan on top of the
   running one every 1.5 seconds, forty of them all repeating the same work and
   all competing for the same disk. Measured 2026-09-13 at load 35: twelve
   minutes after the restart, not one snapshot had completed — the dashboard
   never came back, and `/api/agents` answered nothing at all.

   Whoever asks while one is in flight gets that one. It is at most 1.5 seconds
   older than a brand new one, which is the age the feed ships anyway. */
let snapInFlight: Promise<Agent[]> | null = null;
export function snapshot(): Promise<Agent[]> {
  if (snapInFlight) return snapInFlight;
  snapInFlight = buildSnapshot().finally(() => { snapInFlight = null; });
  return snapInFlight;
}
async function buildSnapshot() {
  const [jobs, live] = await Promise.all([readJobStates(), readAgentsJson()]);
  const list = await trackLanes(await enrichLive(mergeAgents(jobs, live)));
  /* Stamped here rather than merged in: the runtime is a property of how the
     agent was STARTED, and nothing the daemon reports later can revise it. */
  const map: Record<string, string> = await getRuntimeMap();
  for (const a of list) a.runtime = (a.id && map[a.id]) || (a.onBedrock ? 'bedrock' : DEFAULT_RUNTIME);
  return list;
}
