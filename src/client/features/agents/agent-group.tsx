import { agentKey, type AgentGroup as Group } from './agent-helpers';
import { AgentRow } from './agent-row';

export function AgentGroup({ group, selected, onSelect }: { group: Group; selected: string | null; onSelect: (key: string) => void }) {
  return (
    <section aria-label={group.label}>
      <h2 className="px-4 pb-1.5 pt-4 text-xs font-medium text-muted-foreground">{group.label}</h2>
      {group.agents.map((agent) => <AgentRow key={agentKey(agent)} agent={agent} selected={selected === agentKey(agent)} onSelect={onSelect} />)}
    </section>
  );
}
