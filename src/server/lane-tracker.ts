import type { Agent, Lane } from '../shared/types.ts';
import { laneOf } from './lane.ts';
import { notifyLane } from './push.ts';
import { getUi, saveUi } from './ui-state.ts';

const ATTENTION = new Set(['done', 'failed', 'needs']);

const LANE_RULE = 2;

export async function trackLanes(list: Agent[]): Promise<Agent[]> {
  const u = await getUi();

  const quiet = u.laneRule !== LANE_RULE;
  let dirty = false;
  for (const a of list) {
    const k = a.id || ('sess:' + a.sessionId);
    let l: Lane = laneOf(a);

    const auto = u.autoStopped[k];
    if (auto) {
      if (a.alive) { delete u.autoStopped[k]; dirty = true; }
      else l = auto.lane;
    }
    a.autoStoppedAt = u.autoStopped[k]?.at || null;
    const prev = u.lanes[k];
    if (prev !== l) {
      u.lanes[k] = l; dirty = true;

      if (!quiet) {
        u.laneAt[k] = Date.now();
        if (ATTENTION.has(l) && prev !== undefined) {
          u.unread[k] = { at: Date.now(), lane: l };

          if (!u.archived[k]) notifyLane(a, l, { detailLine: a.activity?.said || '' }).catch(() => {});
        }

        if ((l === 'working' || l === 'needs') && u.archived[k]) delete u.archived[k];
      }
    }
    a.lane = l;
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
