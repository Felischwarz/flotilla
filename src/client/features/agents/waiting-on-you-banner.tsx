import { Button } from '@/components/ui/button';

export function WaitingOnYouBanner({ reason, answerInTerminal, onOpenTerminal }: { reason: string; answerInTerminal: boolean; onOpenTerminal: () => void }) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-lg border border-foreground px-3 py-2 text-sm">
      <p className="min-w-0 flex-1"><span className="font-medium">Waiting on you.</span> <span className="font-mono text-xs">{reason}</span></p>
      <Button size="sm" variant={answerInTerminal ? 'default' : 'outline'} onClick={onOpenTerminal}>Answer in terminal</Button>
    </div>
  );
}
