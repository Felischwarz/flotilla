import { snapshot } from './agents.ts';
import type { Agent } from '../shared/types.ts';
import type { SseClient } from './types.ts';

export const sseClients = new Set<SseClient>();
/** One event to the windows of one workspace (or whichever `match` picks). */
export function sseTo(match: (c: SseClient) => boolean, event: string, data: unknown) {
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of sseClients) if (match(c)) { try { c.res.write(line); } catch {} }
}
export function liveByWs() {
  const m: Record<string, number> = {};
  for (const c of sseClients) m[c.ws || 'main'] = (m[c.ws || 'main'] || 0) + 1;
  return m;
}

// ---------------------------------------------------------------------------
// SSE broadcast loop — files are cheap, the CLI is not, so they tick apart.
// ---------------------------------------------------------------------------
/* ONLY WHAT MOVED GOES DOWN THE WIRE.

   The feed used to ship every agent every 1.5 seconds, because ANY byte in the
   list had changed. Measured on this fleet: 502 agents, 1.41 MB per tick — of
   which ONE agent, 1.0 KB, had actually moved. The browser paid for the other
   1.44 MB twice, once parsing it and once collecting 502 fresh objects, on the
   same thread that is meant to be accepting clicks.

   A delta has to be provably in step, so every broadcast carries a sequence
   number: a client exactly one behind gets the difference, anyone else (a new
   connection, a client that missed one) gets the whole list. The browser checks
   the same number and re-fetches if it ever does not add up — a delta applied
   to the wrong base shows agents that no longer exist, which is worse than a
   slow feed. */
export let feedSeq = 1;
let feedTick = 0;
const FEED_FULL_EVERY = 20;          // ticks — 30 seconds
const feedPrev = new Map<string, string>();          // key -> the JSON last sent for it
const feedKey = (a: Agent) => a.id || ('sess:' + a.sessionId);

async function broadcast() {
  if (!sseClients.size) return;
  try {
    const agents = await snapshot();
    const changed = [];              // already serialised; never stringified twice
    const here = new Set();
    for (const a of agents) {
      const k = feedKey(a); here.add(k);
      const j = JSON.stringify(a);
      if (feedPrev.get(k) !== j) { feedPrev.set(k, j); changed.push(j); }
    }
    const gone = [];
    for (const k of feedPrev.keys()) if (!here.has(k)) { gone.push(k); feedPrev.delete(k); }

    const moved = changed.length > 0 || gone.length > 0;
    if (moved) feedSeq++;
    /* THE WHOLE LIST, TWICE A MINUTE, WHATEVER HAPPENED. Three jobs in one
       line: it bounds how far a client can drift from the truth if a delta is
       ever wrong, it is the shape an older page still understands (the `agents`
       event has kept its plain-array body — the sequence number rides in the
       SSE `id:` field, which a browser that does not look for it ignores), and
       it costs 1.4 MB per 30 seconds instead of per 1.5. */
    const resync = (feedTick++ % FEED_FULL_EVERY) === 0;
    let full: string | null = null, delta: string | null = null;
    for (const c of sseClients) {
      if (c.seq === feedSeq && !resync) continue;          // already holds this state
      if (c.seq === feedSeq - 1 && moved && !resync) {
        delta ??= `{"changed":[${changed.join(',')}],"gone":${JSON.stringify(gone)}}`;
        c.res.write(`id: ${feedSeq}\nevent: agents-delta\ndata: ${delta}\n\n`);
      } else {
        full ??= JSON.stringify(agents);
        c.res.write(`id: ${feedSeq}\nevent: agents\ndata: ${full}\n\n`);
      }
      c.seq = feedSeq;
    }
  } catch {}
}

/* A REAL event, not a `:comment`. EventSource swallows comments entirely, so a
   browser cannot tell "nothing changed" (normal — the agents payload is only
   sent on change) from "this stream is a corpse". A named ping gives the client
   a heartbeat it can time out on. */
function ping() {
  const line = `event: ping\ndata: ${Date.now()}\n\n`;
  for (const c of sseClients) { try { c.res.write(line); } catch {} }
}

/* Keeps watching while no browser is open, so an agent that finishes overnight
   is unread in the morning. Slow on purpose — `claude agents --json` costs
   ~0.3s, and nobody is looking. */
function watchUnattended() { if (!sseClients.size) snapshot().catch(() => {}); }

export function startFeed() {
  setInterval(broadcast, 1500);
  setInterval(ping, 15000);
  setInterval(watchUnattended, 12000);
}
