import type { Agent } from '@/api/client';
import { Button } from '@/components/ui/button';
import { StatusIcon } from '@/features/sidebar/status-icon';
import { agentName, statusLabel, statusOf } from '@/state/agent-helpers';
import { AgentMenu } from './agent-menu';
import type { AgentActions } from './use-agent-actions';

interface Props {
  agent: Agent;
  actions: AgentActions;
  onOpenTerminal: () => void;
  onBack?: () => void;
}

export function AgentHeader({ agent, actions, onOpenTerminal, onBack }: Props) {
  const status = statusOf(agent);
  return (
    <header className="flex items-center gap-3 border-b px-6 py-3">
      {onBack && (
        <Button variant="ghost" size="sm" onClick={onBack}>
          Back
        </Button>
      )}
      <h1 className="min-w-0 truncate text-base font-semibold">{agentName(agent)}</h1>
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <StatusIcon status={status} decorative />
        {statusLabel(status)}
      </span>
      <span className="flex-1" />
      {agent.id && status === 'working' && (
        <Button variant="outline" size="sm" disabled={actions.busy} onClick={actions.stop}>
          Stop
        </Button>
      )}
      {agent.id && (status === 'failed' || status === 'stopped') && (
        <Button variant="outline" size="sm" disabled={actions.busy} onClick={actions.restart}>
          Restart
        </Button>
      )}
      <AgentMenu agent={agent} actions={actions} onOpenTerminal={onOpenTerminal} />
    </header>
  );
}
