import { keyOf, type AgentGroup as Group } from './agents';
import { AgentRow } from './agent-row';

/** One heading and the agents under it. */
export function AgentGroup({ group, selected, onSelect }: { group: Group; selected: string | null; onSelect: (key: string) => void }) {
  return (
    <section aria-label={group.label}>
      <h2 className="px-4 pb-1.5 pt-4 text-xs font-medium text-muted-foreground">{group.label}</h2>
      {group.agents.map((agent) => <AgentRow key={keyOf(agent)} agent={agent} selected={selected === keyOf(agent)} onSelect={onSelect} />)}
    </section>
  );
}
