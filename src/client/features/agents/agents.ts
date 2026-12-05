import type { Agent, Lane } from '../../../shared/types.ts';

/** Most urgent first. This order is the page's one sort. */
export const LANES: { id: Lane; label: string }[] = [
  { id: 'needs', label: 'Needs you' },
  { id: 'failed', label: 'Failed' },
  { id: 'working', label: 'Working' },
  { id: 'done', label: 'Done' },
  { id: 'idle', label: 'Idle' },
  { id: 'stopped', label: 'Stopped' },
];
const URGENT: Lane[] = ['needs', 'failed'];
export const isUrgent = (a: Agent) => URGENT.includes(laneOf(a));

export const keyOf = (a: Agent) => a.id || 'sess:' + a.sessionId;
export const laneOf = (a: Agent): Lane => a.lane || 'idle';
export const titleOf = (a: Agent) => a.name || a.id || 'session';
export const laneLabel = (lane: Lane) => LANES.find((l) => l.id === lane)?.label || lane;
export const lastMoved = (a: Agent) => a.laneAt || a.lastPromptAt || Date.parse(a.updatedAt || a.createdAt || '') || a.startedAt || 0;
/** The one line under a name: what it wants, else what it last said, else what it is for. */
export const summaryOf = (a: Agent) => a.waitingFor || a.activity?.said || a.detail || a.intent || (a.cwd || '').split('/').filter(Boolean).pop() || '';

function matches(a: Agent, query: string) {
  const hay = [a.name, a.id, a.cwd, a.intent, a.detail, a.waitingFor, a.activity?.said].filter(Boolean).join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => hay.includes(word));
}

export interface AgentGroup { id: Lane; label: string; agents: Agent[] }

/** Background agents that are not archived, grouped by state, newest first in each group. */
export function groupAgents(agents: Agent[], query = ''): AgentGroup[] {
  const shown = agents.filter((a) => !a.archived && a.kind !== 'interactive' && matches(a, query));
  return LANES
    .map((lane) => ({ ...lane, agents: shown.filter((a) => laneOf(a) === lane.id).sort((x, y) => lastMoved(y) - lastMoved(x)) }))
    .filter((group) => group.agents.length > 0);
}

/** The next agent that wants you after this one, wrapping round, so a queue of
 *  three is walked A, B, C and not A, B, A. */
export function nextUrgent(ordered: Agent[], after: Agent) {
  const at = ordered.findIndex((a) => keyOf(a) === keyOf(after));
  const rest = [...ordered.slice(at + 1), ...ordered.slice(0, Math.max(at, 0))];
  return rest.find((a) => URGENT.includes(laneOf(a))) || null;
}

/** A permission prompt is a menu in the terminal: typed text would pick whatever is highlighted. */
export const needsTerminal = (a: Agent) => /^permission\b/i.test(a.waitingFor || '');
