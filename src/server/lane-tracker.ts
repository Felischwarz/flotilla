import type { Agent, Lane } from '../shared/types.ts';
import { laneOf } from './lane.ts';
import { notifyLane } from './push.ts';
import { getUi, saveUi } from './ui-state.ts';

const ATTENTION = new Set(['done', 'failed', 'needs']);

/* A RULE CHANGE IS NOT AN EVENT.

   Everything below hangs on one thing: the lane CHANGED. That is what marks an
   agent unread, stamps the clock "newest activity" sorts on, and buzzes the
   phone. Which means the day the rule itself changes, every agent the new rule
   reads differently looks exactly like an agent that just did something —
   `blocked` without a pid moved from `idle` to `done`, and that is 154 agents
   on this fleet in one tick: 154 unread marks, 154 push notifications, and 154
   rows stamped with today's time at the top of a list sorted by when things
   happened. All of it false; none of it happened now.

   So the version of the rule that wrote `ui.lanes` is written down beside it,
   and the first pass after it changes only CORRECTS the stored lane. No clock,
   no unread, no push, no un-archiving. The agents appear where they belong,
   keeping the timestamps they actually earned, and the next REAL edge is heard
   like any other. Bump this when laneOf starts answering differently. */
const LANE_RULE = 2;


/** Mark unread on the EDGE into a state that wants you, never on the level —
 *  otherwise an agent you already read goes unread again on every poll. */
export async function trackLanes(list: Agent[]): Promise<Agent[]> {
  const u = await getUi();
  /* One silent pass, and only one: the flag is written at the end of it. The
     body below runs to completion without awaiting anything, so no second
     snapshot can slip in between the reading and the writing of it. */
  const quiet = u.laneRule !== LANE_RULE;
  let dirty = false;
  for (const a of list) {
    const k = a.id || ('sess:' + a.sessionId);
    let l: Lane = laneOf(a);
    /* AN AUTO-STOP IS NOT SOMETHING THE AGENT DID. It was done or waiting on
       you before the fleet took its process away to free the RAM, and to you it
       still is: same lane, same "Finished · 2h ago", no unread mark, no push, no
       sinking to the bottom as "Stopped". Only the process is gone — Reply
       brings it back, and the moment it is alive again it is an agent like any
       other. */
    const auto = u.autoStopped[k];
    if (auto) {
      if (a.alive) { delete u.autoStopped[k]; dirty = true; }
      else l = auto.lane;
    }
    a.autoStoppedAt = u.autoStopped[k]?.at || null;
    const prev = u.lanes[k];
    if (prev !== l) {
      u.lanes[k] = l; dirty = true;
      // The edge is the event. Finishing (or asking) is something the agent
      // DID, so the browser sorts on it like on a prompt — and the foot's
      // "Finished · 12s ago" counts from here, not from the daemon's updatedAt.
      if (!quiet) {
        u.laneAt[k] = Date.now();
        if (ATTENTION.has(l) && prev !== undefined) {
          u.unread[k] = { at: Date.now(), lane: l };
          /* The push hangs on the SAME edge as the unread dot and the sound, not
             beside it. One rule, three outputs — otherwise the phone eventually
             rings for something the dashboard does not consider an event. An
             archived agent is one you said you were done with; it may still go
             unread on the server, but it does not get to buzz your pocket. */
          if (!u.archived[k]) notifyLane(a, l, { detailLine: a.activity?.said || '' }).catch(() => {});
        }
        // Coming back to life un-archives: otherwise you reply to an archived
        // agent and it works away where you cannot see it.
        if ((l === 'working' || l === 'needs') && u.archived[k]) delete u.archived[k];
      }
    }
    a.lane = l;                       // the browser must not compute its own
    a.laneAt = u.laneAt[k] || null;
    a.unread = Boolean(u.unread[k]);
    a.archived = Boolean(u.archived[k]);
    a.archivedAt = u.archived[k] || null;
    a.pinned = Boolean(u.pinned[k]);
    a.pinnedAt = u.pinned[k] || null;
  }
  if (quiet) { u.laneRule = LANE_RULE; dirty = true; }
  if (dirty) saveUi();
  return list;
}
