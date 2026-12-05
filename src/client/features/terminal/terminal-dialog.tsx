import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useTerminal } from './use-terminal';

export function TerminalDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const host = useTerminal(id);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>

      <DialogContent className="flex h-[80vh] flex-col sm:max-w-5xl" onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription className="font-mono text-xs">claude attach {id}</DialogDescription>
        </DialogHeader>
        <div ref={host} className="min-h-0 flex-1 overflow-hidden rounded-md bg-black p-2" />
      </DialogContent>
    </Dialog>
  );
}
