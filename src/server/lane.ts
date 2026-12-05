import type { Agent, Lane } from '../shared/types.ts';

export function laneOf(a: Pick<Agent, 'waitingFor' | 'status' | 'state' | 'stateLive' | 'alive' | 'tempo'>): Lane {
  if (a.waitingFor || a.status === 'waiting') return 'needs';
  if (a.state === 'failed') return 'failed';

  if (a.stateLive) {

    if (a.state === 'blocked' && a.alive) return 'needs';
    if (a.state === 'done') return 'done';
  }
  if (a.alive && (a.status === 'busy' || (a.state === 'working' && a.tempo === 'active'))) return 'working';
  if (a.state === 'done') return 'done';

  if (a.state === 'blocked') return 'done';
  if (a.state === 'stopped') return 'stopped';
  return 'idle';
}
