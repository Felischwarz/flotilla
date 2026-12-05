import { agentKey, type Agent, type AgentStatus } from '../../shared/agent.ts';
import { statusRecord, type UiStateStore } from '../state/ui-state.ts';
import { statusOf } from './status.ts';

const ATTENTION = new Set<AgentStatus>(['done', 'failed', 'needs']);
const STATUS_RULE = 2;

export class StatusTracker {
  private readonly uiState: UiStateStore;

  constructor(uiState: UiStateStore) {
    this.uiState = uiState;
  }

  async attachView(list: Agent[]): Promise<Agent[]> {
    const u = await this.uiState.load();
    for (const a of list) {
      const k = agentKey(a);
      const saved = statusRecord(u, k);
      a.status = statusOf(a);
      a.statusAt = saved.statusAt;
      a.unread = saved.unread;
      a.archived = saved.archived;
      a.archivedAt = saved.archivedAt;
    }
    return list;
  }

  async sync(list: Agent[]): Promise<Agent[]> {
    const u = await this.uiState.update((state) => {
      const quiet = state.statusRule !== STATUS_RULE;
      let dirty = false;

      for (const a of list) {
        const k = agentKey(a);
        const nextStatus = statusOf(a);
        const prev = state.statuses[k];
        if (prev !== nextStatus) {
          state.statuses[k] = nextStatus;
          dirty = true;

          if (!quiet) {
            state.statusAt[k] = Date.now();
            if (ATTENTION.has(nextStatus) && prev !== undefined) {
              state.unread[k] = { at: Date.now(), status: nextStatus };
            }
            if ((nextStatus === 'working' || nextStatus === 'needs') && state.archived[k]) {
              delete state.archived[k];
            }
          }
        }
      }

      if (quiet) {
        state.statusRule = STATUS_RULE;
        dirty = true;
      }
      return dirty;
    });

    for (const a of list) {
      const k = agentKey(a);
      const saved = statusRecord(u, k);
      a.status = saved.status ?? statusOf(a);
      a.statusAt = saved.statusAt;
      a.unread = saved.unread;
      a.archived = saved.archived;
      a.archivedAt = saved.archivedAt;
    }
    return list;
  }
}
