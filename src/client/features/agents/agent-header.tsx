import { Button } from '@/components/ui/button';
import type { Agent } from '@/lib/api';
import { laneLabel, laneOf, titleOf } from './agents';
import { AgentMenu } from './agent-menu';
import { StateIcon } from './state-icon';
import type { AgentActions } from './use-agent-actions';

interface Props { agent: Agent; actions: AgentActions; onOpenTerminal: () => void; onBack?: () => void }

/** Name, state, and the one action that fits the state. The rest is in the menu. */
export function AgentHeader({ agent, actions, onOpenTerminal, onBack }: Props) {
  const lane = laneOf(agent);
  return (
    <header className="flex items-center gap-3 border-b px-6 py-3">
      {onBack && <Button variant="ghost" size="sm" onClick={onBack}>Back</Button>}
      <h1 className="min-w-0 truncate text-base font-semibold">{titleOf(agent)}</h1>
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground"><StateIcon lane={lane} decorative />{laneLabel(lane)}</span>
      <span className="flex-1" />
      {agent.id && lane === 'working' && <Button variant="outline" size="sm" disabled={actions.busy} onClick={actions.stop}>Stop</Button>}
      {agent.id && (lane === 'failed' || lane === 'stopped') && <Button variant="outline" size="sm" disabled={actions.busy} onClick={actions.restart}>Restart</Button>}
      <AgentMenu agent={agent} actions={actions} onOpenTerminal={onOpenTerminal} />
    </header>
  );
}
