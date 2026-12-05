/** What the agent is blocked on, right above where you answer it. */
export function WaitingBanner({ reason, onOpenTerminal }: { reason: string; onOpenTerminal: () => void }) {
  return (
    <p role="status" className="rounded-lg border border-foreground px-3 py-2 text-sm">
      <span className="font-medium">Waiting on you.</span> <span className="font-mono text-xs">{reason}</span>{' '}
      <button type="button" className="underline underline-offset-2" onClick={onOpenTerminal}>Answer in terminal</button>
    </p>
  );
}
