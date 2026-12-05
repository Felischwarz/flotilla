import { snapshot } from './agents.ts';
import type { Agent } from '../shared/types.ts';
import type { SseClient } from './types.ts';

export const sseClients = new Set<SseClient>();

export function sseTo(match: (c: SseClient) => boolean, event: string, data: unknown) {
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of sseClients) if (match(c)) { try { c.res.write(line); } catch {} }
}
export function liveByWs() {
  const m: Record<string, number> = {};
  for (const c of sseClients) m[c.ws || 'main'] = (m[c.ws || 'main'] || 0) + 1;
  return m;
}

export let feedSeq = 1;
let feedTick = 0;
const FEED_FULL_EVERY = 20;
const feedPrev = new Map<string, string>();
const feedKey = (a: Agent) => a.id || ('sess:' + a.sessionId);

async function broadcast() {
  if (!sseClients.size) return;
  try {
    const agents = await snapshot();
    const changed = [];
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

    const resync = (feedTick++ % FEED_FULL_EVERY) === 0;
    let full: string | null = null, delta: string | null = null;
    for (const c of sseClients) {
      if (c.seq === feedSeq && !resync) continue;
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

function ping() {
  const line = `event: ping\ndata: ${Date.now()}\n\n`;
  for (const c of sseClients) { try { c.res.write(line); } catch {} }
}

function watchUnattended() { if (!sseClients.size) snapshot().catch(() => {}); }

export function startFeed() {
  setInterval(broadcast, 1500);
  setInterval(ping, 15000);
  setInterval(watchUnattended, 12000);
}
