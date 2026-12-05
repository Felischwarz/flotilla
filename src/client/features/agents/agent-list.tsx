import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { keyOf, type AgentGroup } from './agents';
import { AgentRow } from './agent-row';

const SEARCH_FROM = 12;

interface Props {
  groups: AgentGroup[];
  count: number;
  selected: string | null;
  query: string;
  onQuery: (query: string) => void;
  onSelect: (key: string) => void;
}

export function AgentList({ groups, count, selected, query, onQuery, onSelect }: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Search earns its place only once the list is longer than a glance. */}
      {(count > SEARCH_FROM || query) && (
        <div className="border-b p-3">
          <Input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search" aria-label="Search agents" />
        </div>
      )}
      <ScrollArea className="min-h-0 flex-1">
        {groups.map((group) => (
          <section key={group.id} aria-label={group.label}>
            <h2 className="px-4 pb-1.5 pt-4 text-xs font-medium text-muted-foreground">
              {group.label}
            </h2>
            {group.agents.map((agent) => (
              <AgentRow key={keyOf(agent)} agent={agent} selected={selected === keyOf(agent)} onSelect={() => onSelect(keyOf(agent))} />
            ))}
          </section>
        ))}
        {groups.length === 0 && (
          <p className="p-6 text-sm text-muted-foreground">{query ? 'Nothing matches.' : 'No agents yet. Start one with New agent.'}</p>
        )}
      </ScrollArea>
    </div>
  );
}
