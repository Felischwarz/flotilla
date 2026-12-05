import type { Agent } from '@/api/client';
import { cn } from '@/lib/utils';
import { agentKey, agentName, agentSummary, statusOf } from '@/state/agent-helpers';
import { StatusIcon } from './status-icon';

export function AgentRow({
  agent,
  selected,
  onSelect,
}: {
  agent: Agent;
  selected: boolean;
  onSelect: (key: string) => void;
}) {
  return (
    <button
      type="button"
      aria-current={selected}
      onClick={() => onSelect(agentKey(agent))}
      className={cn(
        'grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 border-l-2 border-transparent px-4 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground',
        selected && 'border-foreground bg-muted',
      )}
    >
      <StatusIcon status={statusOf(agent)} />
      <span className={cn('truncate text-sm', agent.unread ? 'font-semibold' : 'text-foreground/90')}>
        {agentName(agent)}
      </span>
      {agent.unread ? <span className="size-1.5 rounded-full bg-foreground" role="img" aria-label="unread" /> : <span />}
      <span className="col-start-2 col-end-4 truncate text-xs text-muted-foreground">{agentSummary(agent)}</span>
    </button>
  );
}
