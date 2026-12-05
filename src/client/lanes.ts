import type { Agent, Lane } from './types.ts';

/* ---------------------------------------------------------- traffic light */
/* The server computes the lane and ships it; this is only the fallback for a
   record that arrived without one. Keep the two identical — a second opinion
   about what "working" means is how a running agent ends up filed as Ready. */
/* A MIRROR of `laneOf` in server.mjs, which owns this rule and ships `a.lane`
   with every agent. It only runs if a payload ever arrives without one. Keep
   the two identical. */
function computeLane(a: Agent): Lane {
  if (a.waitingFor || a.status === 'waiting') return 'needs';
  if (a.state === 'failed') return 'failed';
  if (a.stateLive) {
    if (a.state === 'blocked' && a.alive) return 'needs';
    if (a.state === 'done') return 'done';
  }
  if (a.alive && (a.status === 'busy' || (a.state === 'working' && a.tempo === 'active'))) return 'working';
  if (a.state === 'done') return 'done';
  /* A BLOCKED AGENT WITH NO PROCESS IS A FINISHED AGENT.

     `blocked` is trusted above only while the agent still HAS a pid, because
     then it is a live process asking you something right now. That left every
     agent that ended its run blocked with nowhere to go: the daemon reports it
     with no pid, so the line above cannot claim it, and `blocked` matched
     nothing further down, so it fell out of the bottom as `idle` - Ready. It is
     the opposite of ready. Measured 2026-09-13 on this fleet: 154 of 515
     agents, 30 %, sat under Ready with final reports like "tests green,
     awaiting review" and "3 tests still failing". Not one of them was ever
     marked unread, sorted up under newest
     activity, sounded or pushed, because all four of those hang off the lane
     being one that wants you - one missing rule, four silent outputs. That is
     the connection between "it finished quietly" and "it made no sound".

     `done` and not `needs`: the process is gone, so there is nothing left to
     answer, and a queue of 138 rows you cannot act on is not a queue. The run
     is over and the result wants reading, which is exactly what Done means.
     The reason it stopped is not lost - it is the detail line it carried all
     along. This is the same concession the line above makes for `done`: when
     the process is gone, the file is all there is. */
  if (a.state === 'blocked') return 'done';
  if (a.state === 'stopped') return 'stopped';
  return 'idle';
}
/* Claude Code's own footer says "2 shells still running" when a turn is over but
   background shells are not. That gap is exactly why a finished agent looked
   busy, so it is said out loud instead of being left to guess. Not shown while
   working — there it is noise; on a finished agent it is the explanation. */
export const shellNote = (a: Agent) => {
  const n = a.shells ?? 0;
  return n > 0 ? `${n} shell${n > 1 ? 's' : ''} running` : '';
};
export const lane = (a: Agent): Lane => a.lane || computeLane(a);
export const LANE_LABEL: Record<Lane, string> = { needs: 'Needs you', failed: 'Failed', working: 'Working', done: 'Done', stopped: 'Stopped', idle: 'Ready' };
/* Ordered by what wants YOU, not by what is busy. A finished agent is waiting
   for a decision; a working one is waiting on itself and needs nothing. Done
   used to sit fourth, below Working, which buried exactly the rows you came to
   look at. */
export const LANE_ORDER: Record<Lane, number> = { needs: 0, failed: 1, done: 2, working: 3, idle: 4, stopped: 5 };

/* One observer decides which panes are too short for their settings row. CSS
   alone cannot ask "how tall am I" without container queries, and guessing from
   the viewport is wrong the moment panes are stacked. */
/* Two independent squeezes, and mixing them up costs you the thing you were
   trying to protect:
     · HEIGHT decides how tall the draft box may grow      -> .tight
     · WIDTH decides what still fits in the tab row        -> .narrow / .vnarrow
   The jumper arrows were clipped in a pane that was 370px wide and 800px tall
   — not tight by any height measure, which is exactly why a height-keyed rule
   never fired. */
export const LANES = Object.keys(LANE_LABEL);   // derived, so a new lane cannot be forgotten here
