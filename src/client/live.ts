import type { Agent, Layout, WorkspaceInfo } from './types.ts';
import { $ } from './dom.ts';
import { WS, setWsInfo } from './workspace.ts';
import { findAgent, ago } from './format.ts';
import { activityText } from './activity.ts';
import { updateAmbient } from './sound.ts';
import { pipOpen } from './pip.ts';
import { renderList } from './list.ts';
import { adoptLayout, paneKeys } from './layout.ts';
import { isCompose, isTerm } from './term-pane.ts';
import { paneSeen } from './panes.ts';
import { tailPane } from './transcript.ts';
import { FEED_SEQ, applyAgents, refresh, applyDelta, setFeedSeq } from './actions.ts';
import { loadUsage } from './usage.ts';
import { memTimer, loadMemory } from './memory.ts';
import { loadContext } from './context.ts';
import { PD } from './state.ts';

let TICK = 0;

/* ------------------------------------------------------------------- boot */
/* THE LIVE CHAIN, and why it needs three belts.

   Measured: after the server restarted, the EventSource sat at readyState 2
   (CLOSED) and never came back — the page was frozen until a manual reload,
   which is exactly what "sometimes it only updates after I reload" is. The old
   `onerror` handler dimmed a dot and did nothing else.

   So: (1) reconnect on error, with backoff; (2) a HEARTBEAT, because silence is
   ambiguous — the agents payload is only sent when it CHANGES, so "quiet" is
   normal and only a missing ping proves the stream is dead; (3) a poll that
   runs whenever the stream is not demonstrably healthy, so no single mechanism
   is load-bearing on its own. */
let SSE: EventSource | null = null, sseTimer: ReturnType<typeof setTimeout> | undefined, sseBackoff = 1000;
export let LAST_STREAM_AT = 0;   // any traffic at all (ping or agents)
export let LAST_AGENTS_AT = 0;   // a real payload
export function setLastAgentsAt(v: number) { LAST_AGENTS_AT = v; return v; }

const markConn = (ok: boolean) => $('#conn').classList.toggle('on', ok);

export function connectSSE() {
  try { SSE?.close(); } catch {}
  // the workspace rides along: it is how the server knows which ones have a window open
  SSE = new EventSource('/api/events?ws=' + encodeURIComponent(WS));
  SSE.onopen = () => { sseBackoff = 1000; LAST_STREAM_AT = Date.now(); markConn(true); };
  SSE.addEventListener('layout', (e) => { try { const msg: { layout: Layout } = JSON.parse(e.data); adoptLayout(msg); } catch {} });
  SSE.addEventListener('wsinfo', (e) => {
    try {
      const m: { name: string; ws: WorkspaceInfo | null } = JSON.parse(e.data);
      if (m.name === WS) { setWsInfo(m.ws); renderList(); updateAmbient(); }
    } catch {}
  });
  SSE.onerror = () => { markConn(false); reconnectSoon(); };
  SSE.addEventListener('ping', () => { LAST_STREAM_AT = Date.now(); markConn(true); });
  SSE.addEventListener('agents', (e) => {
    LAST_STREAM_AT = LAST_AGENTS_AT = Date.now();
    markConn(true);
    // The sequence number rides in the SSE `id:` field, so the body stays the
    // plain array it has always been.
    setFeedSeq(Number(e.lastEventId) || null);
    const agents: Agent[] = JSON.parse(e.data);
    applyAgents(agents);
  });
  SSE.addEventListener('agents-delta', (e) => {
    LAST_STREAM_AT = LAST_AGENTS_AT = Date.now();
    markConn(true);
    const seq = Number(e.lastEventId) || 0;
    // Out of step: do not guess. A full list costs one request; a wrongly
    // merged one shows agents that are not there any more.
    if (!FEED_SEQ || seq !== FEED_SEQ + 1) { refresh(); return; }
    setFeedSeq(seq);
    const d: { changed?: Agent[]; gone?: string[] } = JSON.parse(e.data);
    applyDelta(d.changed || [], d.gone || []);
  });
}

function reconnectSoon() {
  if (sseTimer) return;
  sseTimer = setTimeout(() => { sseTimer = undefined; connectSSE(); }, sseBackoff);
  sseBackoff = Math.min(15000, Math.round(sseBackoff * 1.8));
}

/* The watchdog. `readyState !== OPEN` catches the measured freeze; the silent
   heartbeat catches the case a proxy holds a socket open that carries nothing.
   Both then do the same two things — poll once so the screen is right NOW, and
   rebuild the stream so it stays right. */
setInterval(() => {
  /* `hidden` used to mean "nobody is looking". With the floating window open
     that is no longer true — the tab is buried on another monitor while the
     numbers are being read. Parking here would freeze them at whatever they
     were when you looked away, and a confident wrong number is the one failure
     this window must not have. */
  if (document.hidden && !pipOpen()) return;
  const dead = Date.now() - LAST_STREAM_AT > 45000;
  if (SSE && SSE.readyState === 1 && !dead) return;
  markConn(false);
  refresh();
  reconnectSoon();
}, 4000);

/* Coming back to the tab must be instant, not "instant in up to four seconds".
   The tail loop parks itself while hidden, so without this the first thing you
   see after switching back is the state you left. */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  refresh();
  for (const k of paneKeys()) if (!isCompose(k) && !isTerm(k) && paneSeen(k)) tailPane(k);
  loadUsage();
  loadContext();
  if (!SSE || SSE.readyState !== 1) connectSSE();
});

setInterval(() => {
  TICK++;
  /* WRITE ONLY WHAT CHANGED. Every sidebar row carries an age now, so this is
     400 nodes a second — and assigning the same string still dirties layout,
     which means re-laying out the whole list once a second for a number that
     reads "14m" either way. Comparing first is free; writing is not. */
  const say = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };
  for (const node of document.querySelectorAll<HTMLElement>('[data-live]')) {
    const a = findAgent(node.dataset.live ?? '');
    if (a) say(node, activityText(a));
  }
  // "Finished · 12s ago" and friends: a timestamp on the node, text from the clock
  for (const node of document.querySelectorAll<HTMLElement>('[data-ago]')) {
    const at = Number(node.dataset.ago);
    if (at) say(node, (node.dataset.agoPrefix || '') + ago(at) + (node.dataset.agoSuffix || ''));
  }
  /* Claude Code writes an assistant message to the transcript only when that
     message is COMPLETE. While a long answer is still being written it exists
     in the live session and nowhere on disk — so a read-only view cannot show
     it, and the conversation looks like it stopped at the last tool call. Say
     so rather than let the gap look like a bug. */
  for (const node of document.querySelectorAll<HTMLElement>('[data-foothint]')) {
    const key = node.dataset.foothint ?? '';
    const st = PD.get(key);
    const gap = st?.lastEventTs ? (Date.now() - st.lastEventTs) / 1000 : 0;
    node.textContent = gap > 25 ? 'writing — appears when finished' : 'still working';
    node.classList.toggle('waiting', gap > 25);
  }
}, 1000);

/* The conversation tails on its own clock — measured, the agents payload only
   changes every few seconds because agents work in bursts. */
setInterval(() => {
  if (document.hidden) return;
  // Every open conversation, not only the ones the feed calls "working". A quiet
  // pane was not dead before — `updatePane` tails it on every agents payload —
  // but that made its liveness BORROWED from the feed, which is the one thing
  // that can freeze. Measured over 22s: 17 tails for "working" against 6 for
  // "done"/"idle"; now 15/15/15, on this loop's own clock. The request is a
  // byte-offset delta, so a conversation that did not move costs one empty
  // answer.
  for (const k of paneKeys()) {
    if (isCompose(k) || isTerm(k) || !paneSeen(k)) continue;
    if (findAgent(k)) tailPane(k);
  }
}, 2000);

setInterval(loadUsage, 60000);
// The strip costs ~20 ms on the server (vm_stat + sysctl); the panel keeps its own faster clock.
setInterval(() => { if (!document.hidden && !memTimer) loadMemory(false); }, 15000);
// Slower than usage on purpose: the baseline moves when someone edits a doc,
// not every minute, and the route walks every project's transcripts.
setInterval(loadContext, 90000);
