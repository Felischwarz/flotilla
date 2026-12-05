import type { Agent } from './types.ts';

/* ------------------------------------------------------- activity phrasing */
/* No invented verbs. A rotating "Untangling…" is decoration that changes on a
   timer rather than on anything the agent did — the clock alone already says
   it is alive, and the tool name is the only word here that is a fact. */
/* THE timer. It runs from the moment your prompt went in, and from nothing
   else — the same clock Claude Code puts in its own footer ("Crunched for
   1h 36m 5s").

   It used to count from the last ACTIVITY event, so it reset to zero on every
   tool call. A turn that had been going for an hour and a half read "3s", which
   is precisely how an agent that is stuck looks like one that is thriving: the
   number was never large, no matter how long nothing happened. One clock, one
   meaning, in the row and in the pane. */
/* MEMOISED PER RECORD, because sorting asks this thousands of times: a
   500-agent sort makes ~4500 comparisons, each parsing two ISO date strings —
   measured at 12ms, the largest single item in a render pass. A WeakMap rather
   than a field on the agent, so the cache cannot travel with a copy of the
   record and cannot be seen by anything that serialises one. It cannot go
   stale either: an agent that changed arrives as a NEW object. */
const PTS = new WeakMap<Agent, number>();
export const promptStart = (a: Agent) => {
  let v = PTS.get(a);
  if (v === undefined) PTS.set(a, v = (a.lastPromptAt || Date.parse(String(a.updatedAt || a.createdAt || 0)) || a.startedAt || 0));
  return v;
};

/* `ago()` is deliberately coarse ("4m") because in the list it answers "how long
   ago". A running turn is a STOPWATCH and needs the seconds to move, or it
   looks frozen. */
function elapsed(t: number) {
  if (!t) return '';
  const total = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60), s = total % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export const TIMER_TITLE = 'Since your last prompt went in — not since the last tool call.';
export function activityText(a: Agent) {
  const tool = a.activity?.kind === 'tool' ? a.activity.tool : null;
  const t = elapsed(promptStart(a));
  if (t && tool) return `${t} · ${tool}`;   // the clock first: it is the point
  return t || tool || '';
}
