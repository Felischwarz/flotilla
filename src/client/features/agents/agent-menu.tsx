import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { Agent } from '@/lib/api';
import { titleOf } from './agents';
import type { AgentActions } from './use-agent-actions';

export function AgentMenu({ agent, actions, onOpenTerminal }: { agent: Agent; actions: AgentActions; onOpenTerminal: () => void }) {
  const confirmDelete = () => {
    if (confirm(`Delete ${titleOf(agent)}? Its conversation goes with it.`)) void actions.remove();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="More actions"><MoreHorizontal /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!agent.id} onSelect={onOpenTerminal}>Open terminal</DropdownMenuItem>
        <DropdownMenuItem disabled={!agent.id || actions.busy} onSelect={actions.restart}>Restart</DropdownMenuItem>
        <DropdownMenuItem disabled={!agent.id || !agent.alive || actions.busy} onSelect={actions.stop}>Stop</DropdownMenuItem>
        {/* Archiving only hides it; a running agent would carry on unseen. */}
        <DropdownMenuItem disabled={agent.alive || actions.busy} onSelect={actions.archive}>{agent.alive ? 'Archive (stop it first)' : 'Archive'}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!agent.id} onSelect={confirmDelete}>Delete…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
