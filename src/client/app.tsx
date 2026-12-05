import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AgentList } from '@/features/agents/agent-list';
import { AgentPanel } from '@/features/agents/agent-panel';
import { groupAgents, needsAttention, agentKey, nextNeedingAttention } from '@/features/agents/agent-helpers';
import { useAgents } from '@/features/agents/use-agents';
import { useSelectedAgent } from '@/features/agents/use-selected-agent';
import { NewAgentDialog } from '@/features/new-agent/new-agent-dialog';
import { useMediaQuery } from '@/hooks/use-media-query';
import type { Agent } from '@/lib/api';
import { cn } from '@/lib/utils';

export function App() {
  const { agents, loaded, connected, reload } = useAgents();
  const [query, setQuery] = useState('');
  const [newAgentOpen, setNewAgentOpen] = useState(false);
  const isWideWindow = useMediaQuery('(min-width: 768px)');

  const agentsInListOrder = useMemo(() => groupAgents(agents).flatMap((group) => group.agents), [agents]);
  const groups = useMemo(() => groupAgents(agents, query), [agents, query]);
  const agentsMatchingSearch = useMemo(() => groups.flatMap((group) => group.agents), [groups]);
  const { current, selected, select } = useSelectedAgent(agentsInListOrder, agentsMatchingSearch, isWideWindow);

  const openNextNeedingAttention = (from: Agent) => {
    const next = needsAttention(from) && nextNeedingAttention(agentsInListOrder, from);
    if (next) select((open) => (open === agentKey(from) ? agentKey(next) : open));
  };

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-4 border-b px-4">
        <span className="text-sm font-semibold">flotilla</span>
        <span className="flex-1" />
        {!connected && <span role="status" className="text-sm">Reconnecting…</span>}
        <Button size="sm" onClick={() => setNewAgentOpen(true)}><Plus />New agent</Button>
      </header>
      <main className="flex min-h-0 flex-1">
        <aside className={cn('min-h-0 w-full border-r md:w-88 md:shrink-0', current && !isWideWindow && 'hidden')}>
          <AgentList groups={groups} loaded={loaded} count={agentsInListOrder.length} selected={selected} query={query} onQuery={setQuery} onSelect={select} />
        </aside>
        {current && <AgentPanel key={agentKey(current)} agent={current} onReplySent={openNextNeedingAttention} onAgentChanged={reload} onBack={isWideWindow ? undefined : () => select(null)} />}
        {!current && isWideWindow && loaded && <p className="grid flex-1 place-content-center text-sm text-muted-foreground">Choose an agent on the left, or start one with New agent.</p>}
      </main>
      <NewAgentDialog open={newAgentOpen} onOpenChange={setNewAgentOpen} onStarted={reload} />
    </div>
  );
}
