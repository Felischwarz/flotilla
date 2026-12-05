import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AppMenu } from '@/features/app-menu/app-menu';
import { AgentList } from '@/features/agents/agent-list';
import { AgentView } from '@/features/agents/agent-view';
import { groupAgents, isUrgent, keyOf, nextUrgent } from '@/features/agents/agents';
import { FleetCounts } from '@/features/agents/fleet-counts';
import { useAgents } from '@/features/agents/use-agents';
import { useSelection } from '@/features/agents/use-selection';
import { NewAgentDialog } from '@/features/new-agent/new-agent-dialog';
import { useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/utils';

/** List on the left, one agent on the right. On a narrow window, one or the other. */
export function App() {
  const { agents, connected, reload } = useAgents();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const wide = useMediaQuery('(min-width: 768px)');

  const ordered = useMemo(() => groupAgents(agents).flatMap((group) => group.agents), [agents]);
  const groups = useMemo(() => groupAgents(agents, query), [agents, query]);
  const listed = useMemo(() => groups.flatMap((group) => group.agents), [groups]);
  const { current, selected, select } = useSelection(ordered, listed, wide);

  /* After answering an agent that wanted you, move on to the next one that does:
     answer, next, answer, next. A reply to any other agent leaves you where you are. */
  const advance = () => {
    const next = current && isUrgent(current) && nextUrgent(ordered, current);
    if (next) select(keyOf(next));
  };

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-4 border-b px-4">
        <span className="text-sm font-semibold">flotilla</span>
        <FleetCounts agents={ordered} />
        <span className="flex-1" />
        {!connected && <span role="status" className="text-sm">Reconnecting…</span>}
        <AppMenu />
        <Button size="sm" onClick={() => setCreating(true)}><Plus />New agent</Button>
      </header>
      <main className="flex min-h-0 flex-1">
        <aside className={cn('min-h-0 w-full border-r md:w-88 md:shrink-0', current && !wide && 'hidden')}>
          <AgentList groups={groups} selected={selected} query={query} onQuery={setQuery} onSelect={select} />
        </aside>
        {current && <AgentView key={keyOf(current)} agent={current} onReplied={advance} onChanged={reload} onBack={wide ? undefined : () => select(null)} />}
        {!current && wide && <p className="grid flex-1 place-content-center text-sm text-muted-foreground">Choose an agent on the left, or start one with New agent.</p>}
      </main>
      <NewAgentDialog open={creating} onOpenChange={setCreating} onStarted={reload} />
    </div>
  );
}
