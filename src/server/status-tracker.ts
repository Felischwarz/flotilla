import type { Agent, AgentStatus } from '../shared/types.ts';
import { statusOf } from './status.ts';
import { notifyStatus } from './push.ts';
import { getUi, saveUi } from './ui-state.ts';

const ATTENTION = new Set(['done', 'failed', 'needs']);

const STATUS_RULE = 2;

export async function trackStatuses(list: Agent[]): Promise<Agent[]> {
  const u = await getUi();

  const quiet = u.statusRule !== STATUS_RULE;
  let dirty = false;
  for (const a of list) {
    const k = a.id || ('sess:' + a.sessionId);
    let l: AgentStatus = statusOf(a);

    const auto = u.autoStopped[k];
    if (auto) {
      if (a.alive) { delete u.autoStopped[k]; dirty = true; }
      else l = auto.status;
    }
    a.autoStoppedAt = u.autoStopped[k]?.at || null;
    const prev = u.statuses[k];
    if (prev !== l) {
      u.statuses[k] = l; dirty = true;

      if (!quiet) {
        u.statusAt[k] = Date.now();
        if (ATTENTION.has(l) && prev !== undefined) {
          u.unread[k] = { at: Date.now(), status: l };

          if (!u.archived[k]) notifyStatus(a, l, { detailLine: a.activity?.said || '' }).catch(() => {});
        }

        if ((l === 'working' || l === 'needs') && u.archived[k]) delete u.archived[k];
      }
    }
    a.status = l;
    a.statusAt = u.statusAt[k] || null;
    a.unread = Boolean(u.unread[k]);
    a.archived = Boolean(u.archived[k]);
    a.archivedAt = u.archived[k] || null;
    a.pinned = Boolean(u.pinned[k]);
    a.pinnedAt = u.pinned[k] || null;
  }
  if (quiet) { u.statusRule = STATUS_RULE; dirty = true; }
  if (dirty) saveUi();
  return list;
}
