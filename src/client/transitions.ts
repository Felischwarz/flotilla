import type { Lane } from './types.ts';
import { keyOf } from './format.ts';
import { lane } from './lanes.ts';
import { beep, flashFrame } from './sound.ts';
import { ATTENTION_LANES, inFleet } from './list.ts';
import { AGENTS } from './state.ts';

let PREV = new Map<string, Lane>();
export let PREV_UNREAD = new Map<string, boolean>();     // key -> was it unread last time we looked
let BOOTED = false;
/* THE SOUND IS THE EDGE INTO UNREAD, not every lane edge.

   A lane edge is not the same thing as an event you want to hear. It also fires
   on the bookkeeping: `needs → done` the moment you answer, `done → working →
   done` when the daemon and a state file disagree for one poll, `idle → done`
   when a record finally catches up. That is exactly the "two or three sounds in
   a row while the agent is not even finished".

   The server already decides what deserves you, once, in trackLanes: it marks
   an agent UNREAD on the edge into an attention lane — and the mark STAYS until
   you read it. Following that flag instead means one sound per real event, and
   silence for as long as the same event is still sitting there unread.

   Three further gates, all against the same complaint:
   - only agents that are in the fleet ring; an archived row and a hidden
     interactive terminal are things you cannot even see;
   - a cooldown per agent AND KIND of event, so one that flaps after you have
     read it cannot ring twice inside it — while an agent that finishes and
     then asks you something 5 seconds later still gets to ask, because a
     question is not a repeat of a finish;
   - an agent seen for the FIRST time is never an event — that is a page load
     finding old work, not an agent finishing. */
const BEEP_COOLDOWN = 30000;
const BEEP_AT = new Map<string, number>();           // key + lane -> when this agent last rang
export function detectTransitions() {
  const next = new Map<string, Lane>(), nextUnread = new Map<string, boolean>();
  let loud: 'needs' | 'failed' | 'done' | null = null;
  const now = Date.now();
  for (const a of AGENTS) {
    const k = keyOf(a), l = lane(a), unread = Boolean(a.unread);
    next.set(k, l); nextUnread.set(k, unread);
    /* Only the FIRST payload is exempt, and only because a page load finding
       old work is not the work happening. A key that turns up later is not the
       same thing: the page has been watching, so an agent it has never seen
       before, already unread and already in a lane that wants you, is an agent
       that appeared and finished between two looks. That used to be swallowed
       on the theory that an unknown key is a page load — which is true exactly
       once, and this is the once. (Keys that merely dropped out of a payload
       are carried over below, so a one-tick gap in the feed cannot turn a
       known agent back into a stranger.) */
    if (!BOOTED) continue;
    const rose = unread && !PREV_UNREAD.get(k);       // the edge into unread
    /* The one case that must ring THROUGH a standing unread mark: an agent you
       left unread finishes, gets picked up again and now asks you something.
       Being already marked is no reason to stay silent about a new question. */
    const asksNow = l === 'needs' && PREV.get(k) !== 'needs';
    if (!rose && !asksNow) continue;
    if (!ATTENTION_LANES.has(l) || !inFleet(a)) continue;
    const ring = k + '|' + l;
    /* THE COOLDOWN BELONGS TO THE TEST THAT CAN FLAP, AND ONLY TO IT.
       `asksNow` reads a lane edge, and lanes do flap: the daemon and a state
       file disagree for a poll and the same question arrives twice. `rose`
       cannot — it is the edge into the SERVER's unread mark, and that mark
       stands until you read it, so a second rise means you read the first one
       and the agent came back with something new. Sharing one 30-second gate
       made exactly that case silent: answer an agent, it finishes again inside
       half a minute, and nothing is heard. */
    if (!rose && now - (BEEP_AT.get(ring) || 0) < BEEP_COOLDOWN) continue;
    BEEP_AT.set(ring, now);
    if (l === 'needs') loud = 'needs';
    else if (l === 'failed' && loud !== 'needs') loud = 'failed';
    else if (l === 'done' && !loud) loud = 'done';
  }
  /* An agent missing from this payload keeps its last known answer instead of
     being forgotten. The feed drops rows (`gone`) on its own schedule, and a
     row that comes back after one tick away would otherwise arrive as a key
     nobody has ever seen — indistinguishable, now that a new key may ring,
     from an agent that just finished. */
  for (const [k, v] of PREV) if (!next.has(k)) next.set(k, v);
  for (const [k, v] of PREV_UNREAD) if (!nextUnread.has(k)) nextUnread.set(k, v);
  PREV = next;
  PREV_UNREAD = nextUnread;
  if (loud) { beep(loud); flashFrame(loud); }
  BOOTED = true;
}
