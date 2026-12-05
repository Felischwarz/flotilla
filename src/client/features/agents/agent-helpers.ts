import type { Agent, Lane as AgentStatus } from '../../../shared/types.ts';

const STATUS_GROUPS: { id: string; label: string; statuses: AgentStatus[] }[] = [
  { id: 'needs', label: 'Needs you', statuses: ['needs', 'failed'] },
  { id: 'working', label: 'Working', statuses: ['working'] },
  { id: 'done', label: 'Done', statuses: ['done'] },
  { id: 'idle', label: 'Idle', statuses: ['idle', 'stopped'] },
];
const STATUS_LABELS: Record<AgentStatus, string> = { needs: 'Needs you', failed: 'Failed', working: 'Working', done: 'Done', idle: 'Idle', stopped: 'Stopped' };
const ATTENTION_STATUSES: AgentStatus[] = ['needs', 'failed'];
export const needsAttention = (a: Agent) => ATTENTION_STATUSES.includes(statusOf(a));

export const agentKey = (a: Agent) => a.id || 'sess:' + a.sessionId;
export const statusOf = (a: Agent): AgentStatus => a.lane || 'idle';
export const agentName = (a: Agent) => a.name || a.id || 'session';
export const statusLabel = (status: AgentStatus) => STATUS_LABELS[status];
export const lastActivityAt = (a: Agent) => a.laneAt || a.lastPromptAt || Date.parse(a.updatedAt || a.createdAt || '') || a.startedAt || 0;

export const agentSummary = (a: Agent) => a.waitingFor || a.activity?.said || a.detail || a.intent || (a.cwd || '').split('/').filter(Boolean).pop() || '';

function matches(a: Agent, query: string) {
  const hay = [a.name, a.id, a.cwd, a.intent, a.detail, a.waitingFor, a.activity?.said].filter(Boolean).join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => hay.includes(word));
}

export interface AgentGroup { id: string; label: string; agents: Agent[] }

export function groupAgents(agents: Agent[], query = ''): AgentGroup[] {
  const shown = agents.filter((a) => !a.archived && a.kind !== 'interactive' && matches(a, query));
  return STATUS_GROUPS
    .map(({ id, label, statuses }) => ({ id, label, agents: shown.filter((a) => statuses.includes(statusOf(a))).sort((x, y) => lastActivityAt(y) - lastActivityAt(x)) }))
    .filter((group) => group.agents.length > 0);
}

export function nextNeedingAttention(agentsInListOrder: Agent[], after: Agent) {
  const at = agentsInListOrder.findIndex((a) => agentKey(a) === agentKey(after));
  const rest = [...agentsInListOrder.slice(at + 1), ...agentsInListOrder.slice(0, Math.max(at, 0))];
  return rest.find(needsAttention) || null;
}

export const mustAnswerInTerminal = (a: Agent) => Boolean(a.waitingFor) && !/^stalled\b/i.test(a.waitingFor || '');
