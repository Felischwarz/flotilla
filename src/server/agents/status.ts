import type { Agent, AgentStatus } from '../../shared/agent.ts';

export function statusOf(
  a: Pick<Agent, 'waitingFor' | 'processStatus' | 'state' | 'stateLive' | 'alive' | 'tempo'>,
): AgentStatus {
  if (a.waitingFor || a.processStatus === 'waiting') return 'needs';
  if (a.state === 'failed') return 'failed';

  if (a.stateLive) {
    if (a.state === 'blocked' && a.alive) return 'needs';
    if (a.state === 'done') return 'done';
  }
  if (a.alive && (a.processStatus === 'busy' || (a.state === 'working' && a.tempo === 'active'))) return 'working';
  if (a.state === 'done') return 'done';
  if (a.state === 'blocked') return 'done';
  if (a.state === 'stopped') return 'stopped';
  return 'idle';
}
