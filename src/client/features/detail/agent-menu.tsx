import { MoreHorizontal } from 'lucide-react';
import type { Agent } from '@/api/client';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { agentName } from '@/state/agent-helpers';
import type { AgentActions } from './use-agent-actions';

export function AgentMenu({
  agent,
  actions,
  onOpenTerminal,
}: {
  agent: Agent;
  actions: AgentActions;
  onOpenTerminal: () => void;
}) {
  const confirmDelete = () => {
    if (confirm(`Delete ${agentName(agent)}? Its conversation goes with it.`)) void actions.remove();
  };
  const confirmArchive = () => {
    if (confirm(`Archive ${agentName(agent)}? It leaves this list and there is no view to bring it back from.`)) {
      void actions.archive();
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="More actions">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!agent.id} onSelect={onOpenTerminal}>
          Open terminal
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!agent.id || actions.busy} onSelect={actions.restart}>
          Restart
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!agent.id || !agent.alive || actions.busy} onSelect={actions.stop}>
          Stop
        </DropdownMenuItem>
        <DropdownMenuItem disabled={agent.alive || actions.busy} onSelect={confirmArchive}>
          {agent.alive ? 'Archive (stop first)' : 'Archive…'}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!agent.id || actions.busy} onSelect={confirmDelete}>
          Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
