import {
  agentKey,
  ATTENTION_STATUSES,
  statusLabel,
  type Agent,
  type AgentStatus,
} from '../../shared/agent.ts';

export { agentKey, statusLabel };

const STATUS_GROUPS: { id: string; label: string; statuses: AgentStatus[] }[] = [
  { id: 'needs', label: 'Needs you', statuses: ['needs', 'failed'] },
  { id: 'working', label: 'Working', statuses: ['working'] },
  { id: 'done', label: 'Done', statuses: ['done'] },
  { id: 'idle', label: 'Idle', statuses: ['idle', 'stopped'] },
];

export const statusOf = (a: Agent): AgentStatus => a.status || 'idle';
export const needsAttention = (a: Agent): boolean => ATTENTION_STATUSES.includes(statusOf(a));
export const agentName = (a: Agent): string => a.name || a.id || 'session';
export const lastActivityAt = (a: Agent): number =>
  a.statusAt || a.lastPromptAt || Date.parse(a.updatedAt || a.createdAt || '') || a.startedAt || 0;

export const agentSummary = (a: Agent): string =>
  a.waitingFor || a.activity?.said || a.detail || a.intent || (a.cwd || '').split('/').filter(Boolean).pop() || '';

export const mustAnswerInTerminal = (a: Agent): boolean =>
  Boolean(a.waitingFor) && !/^stalled\b/i.test(a.waitingFor || '');

function matches(a: Agent, query: string): boolean {
  const hay = [a.name, a.id, a.cwd, a.intent, a.detail, a.waitingFor, a.activity?.said]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

export interface AgentGroup {
  id: string;
  label: string;
  agents: Agent[];
}

export function groupAgents(agents: Agent[], query = ''): AgentGroup[] {
  const shown = agents.filter((a) => !a.archived && a.kind !== 'interactive' && matches(a, query));
  return STATUS_GROUPS.map(({ id, label, statuses }) => ({
    id,
    label,
    agents: shown
      .filter((a) => statuses.includes(statusOf(a)))
      .sort((x, y) => lastActivityAt(y) - lastActivityAt(x)),
  })).filter((group) => group.agents.length > 0);
}

export function nextNeedingAttention(agentsInListOrder: Agent[], after: Agent): Agent | null {
  const at = agentsInListOrder.findIndex((a) => agentKey(a) === agentKey(after));
  const rest = [...agentsInListOrder.slice(at + 1), ...agentsInListOrder.slice(0, Math.max(at, 0))];
  return rest.find(needsAttention) || null;
}
