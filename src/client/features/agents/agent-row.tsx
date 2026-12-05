import type { Agent } from '@/lib/api';
import { ago } from '@/lib/format';
import { cn } from '@/lib/utils';
import { laneOf, lastMoved, summaryOf, titleOf } from './agents';
import { StateIcon } from './state-icon';

export function AgentRow({ agent, selected, onSelect }: { agent: Agent; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected}
      onClick={onSelect}
      className={cn(
        'grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 border-l-2 border-transparent px-4 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground',
        selected && 'border-foreground bg-muted',
      )}
    >
      <StateIcon lane={laneOf(agent)} />
      <span className={cn('truncate text-sm', agent.unread ? 'font-semibold' : 'text-foreground/90')}>{titleOf(agent)}</span>
      <span className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
        {agent.unread && <span className="size-1.5 rounded-full bg-foreground" role="img" aria-label="unread" />}
        {ago(lastMoved(agent))}
      </span>
      <span className="col-start-2 col-end-4 truncate text-xs text-muted-foreground">{summaryOf(agent)}</span>
    </button>
  );
}
