import { Button } from '@/components/ui/button';

/** What the agent is blocked on, right above where you answer it. A permission
 *  prompt can only be answered in the terminal, so there the button is the answer. */
export function WaitingBanner({ reason, terminalOnly, onOpenTerminal }: { reason: string; terminalOnly: boolean; onOpenTerminal: () => void }) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-lg border border-foreground px-3 py-2 text-sm">
      <p className="min-w-0 flex-1"><span className="font-medium">Waiting on you.</span> <span className="font-mono text-xs">{reason}</span></p>
      <Button size="sm" variant={terminalOnly ? 'default' : 'outline'} onClick={onOpenTerminal}>Answer in terminal</Button>
    </div>
  );
}
