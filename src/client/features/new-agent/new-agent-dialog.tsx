import type { FormEvent, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useNewAgent } from './use-new-agent';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: () => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
      {label}
      {children}
    </label>
  );
}

export function NewAgentDialog({ open, onOpenChange, onStarted }: Props) {
  const agent = useNewAgent(open, onStarted);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await agent.start()) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>New agent</DialogTitle>
            <DialogDescription>It starts in the background and shows up in the list.</DialogDescription>
          </DialogHeader>
          <Field label="What should it do?">
            <Textarea
              autoFocus
              required
              rows={5}
              value={agent.form.prompt}
              onChange={(e) => agent.set('prompt')(e.target.value)}
              className="max-h-72"
            />
          </Field>
          <Field label="Folder">
            <Input
              required
              list="folders"
              value={agent.form.cwd}
              onChange={(e) => agent.set('cwd')(e.target.value)}
              className="font-mono text-xs"
            />
            <datalist id="folders">
              {agent.folders.map((folder) => (
                <option key={folder} value={folder} />
              ))}
            </datalist>
          </Field>
          {agent.error && (
            <p role="alert" className="text-sm">
              {agent.error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={agent.busy || !agent.ready}>
              {agent.busy ? 'Starting…' : 'Start'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
