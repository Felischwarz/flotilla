import type { FormEvent, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useNewAgent } from './use-new-agent';

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="grid gap-1.5 text-sm">{label}{children}</label>
);
const DEFAULT_MODEL = 'default';

interface Props { open: boolean; onOpenChange: (open: boolean) => void; onStarted: () => void }

/** Prompt first, folder second. Everything else is optional and stays folded. */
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
            <DialogDescription>Runs <code>claude --bg</code> in the folder you choose.</DialogDescription>
          </DialogHeader>
          <Field label="What should it do?">
            <Textarea autoFocus required rows={5} value={agent.form.prompt} onChange={(e) => agent.set('prompt')(e.target.value)} className="max-h-72" />
          </Field>
          <Field label="Folder">
            <Input required list="folders" value={agent.form.cwd} onChange={(e) => agent.set('cwd')(e.target.value)} className="font-mono text-xs" />
            <datalist id="folders">{agent.folders.map((folder) => <option key={folder} value={folder} />)}</datalist>
          </Field>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Options</summary>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Field label="Name">
                <Input value={agent.form.name} onChange={(e) => agent.set('name')(e.target.value)} placeholder="optional" />
              </Field>
              <Field label="Model">
                <Select value={agent.form.model || DEFAULT_MODEL} onValueChange={(v) => agent.set('model')(v === DEFAULT_MODEL ? '' : v)}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_MODEL}>default</SelectItem>
                    {agent.models.map((model) => <SelectItem key={model} value={model}>{model}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </details>
          {agent.error && <p role="alert" className="text-sm">{agent.error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={agent.busy || !agent.ready}>{agent.busy ? 'Starting…' : 'Start'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
