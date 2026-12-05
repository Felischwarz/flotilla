import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { AgentGroup as Group } from './agents';
import { AgentGroup } from './agent-group';

const SEARCH_FROM = 12;

interface Props {
  groups: Group[];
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
        {groups.map((group) => <AgentGroup key={group.id} group={group} selected={selected} onSelect={onSelect} />)}
        {groups.length === 0 && (
          <p className="p-6 text-sm text-muted-foreground">{query ? 'Nothing matches.' : 'No agents yet. Start one with New agent.'}</p>
        )}
      </ScrollArea>
    </div>
  );
}
