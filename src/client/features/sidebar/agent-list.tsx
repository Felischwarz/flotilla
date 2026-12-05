import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { agentKey, type AgentGroup } from '@/state/agent-helpers';
import { AgentRow } from './agent-row';

const SEARCH_FROM = 12;

interface Props {
  groups: AgentGroup[];
  loaded: boolean;
  count: number;
  selected: string | null;
  query: string;
  onQuery: (query: string) => void;
  onSelect: (key: string) => void;
}

export function AgentList({ groups, loaded, count, selected, query, onQuery, onSelect }: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {(count > SEARCH_FROM || query) && (
        <div className="border-b p-3">
          <Input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search" aria-label="Search agents" />
        </div>
      )}
      <ScrollArea className="min-h-0 flex-1">
        {groups.map((group) => (
          <section key={group.id} aria-label={group.label}>
            <h2 className="px-4 pb-1.5 pt-4 text-xs font-medium text-muted-foreground">{group.label}</h2>
            {group.agents.map((agent) => (
              <AgentRow
                key={agentKey(agent)}
                agent={agent}
                selected={selected === agentKey(agent)}
                onSelect={onSelect}
              />
            ))}
          </section>
        ))}
        {loaded && groups.length === 0 && (
          <p className="p-6 text-sm text-muted-foreground">
            {query ? 'Nothing matches.' : 'No agents yet. Start one with New agent.'}
          </p>
        )}
      </ScrollArea>
    </div>
  );
}
