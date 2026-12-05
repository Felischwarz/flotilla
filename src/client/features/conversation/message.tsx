import type { TranscriptEvent } from '@/lib/api';
import { Markdown } from './markdown';

export const textOf = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'text' ? [b.text] : [])).join('\n\n');
export const toolsOf = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'tool_use' ? [b.name] : []));

/** One turn: your prompt as a bubble, Claude's answer as plain text with its tool calls named underneath. */
export function Message({ event }: { event: TranscriptEvent }) {
  const mine = event.role === 'user';
  const text = textOf(event);
  const tools = toolsOf(event);
  return (
    <article className={mine ? 'self-end rounded-xl border bg-muted px-4 py-2.5' : undefined}>
      <h3 className="sr-only">{mine ? 'You' : 'Claude'}</h3>
      {text && <Markdown>{text}</Markdown>}
      {tools.length > 0 && <p className="mt-1.5 font-mono text-xs text-muted-foreground">{tools.join(' · ')}</p>}
    </article>
  );
}
