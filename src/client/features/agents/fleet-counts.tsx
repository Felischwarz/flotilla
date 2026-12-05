import type { Agent, Lane } from '@/lib/api';
import { cn } from '@/lib/utils';
import { laneOf } from './agents';

/** The three numbers worth a glance. Failed only shows when there is one. */
export function FleetCounts({ agents }: { agents: Agent[] }) {
  const count = (lane: Lane) => agents.filter((a) => laneOf(a) === lane).length;
  const needs = count('needs'), failed = count('failed');
  return (
    <p className="flex gap-3 text-sm text-muted-foreground" aria-live="polite">
      <span className={cn(needs > 0 && 'font-medium text-foreground')}>{needs} {needs === 1 ? 'needs' : 'need'} you</span>
      {failed > 0 && <span className="font-medium text-foreground">{failed} failed</span>}
      <span>{count('working')} working</span>
    </p>
  );
}
