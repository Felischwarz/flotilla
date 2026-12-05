import { memo } from 'react';
import type { TranscriptEvent } from '@/lib/api';
import { Markdown } from './markdown';

export const textOf = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'text' ? [b.text] : [])).join('\n\n');
const toolBlocks = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'tool_use' ? [b] : []));
/** Tool calls that are plumbing. A question or a plan is not: it is the agent handing the turn back. */
export const toolsOf = (event: TranscriptEvent) => toolBlocks(event).filter((b) => !b.ask && !b.plan).map((b) => b.name);
const questionsOf = (event: TranscriptEvent) => toolBlocks(event).flatMap((b) => b.ask || []);
const planOf = (event: TranscriptEvent) => toolBlocks(event).map((b) => b.plan).find(Boolean) || '';
export const hasWords = (event: TranscriptEvent) => textOf(event) !== '' || toolBlocks(event).length > 0;

/** One turn: your prompt as a bubble, Claude's answer as plain text with its tool calls named underneath. */
export const Message = memo(function Message({ event }: { event: TranscriptEvent }) {
  const mine = event.role === 'user';
  const text = textOf(event);
  const tools = toolsOf(event);
  return (
    <article className={mine ? 'self-end rounded-xl border bg-muted px-4 py-2.5' : undefined}>
      <h3 className="sr-only">{mine ? 'You' : 'Claude'}</h3>
      {text && <Markdown>{text}</Markdown>}
      {planOf(event) && <div className="mt-2 rounded-lg border px-3 py-2"><p className="text-xs font-medium text-muted-foreground">Plan for your approval</p><Markdown>{planOf(event)}</Markdown></div>}
      {questionsOf(event).map((q) => (
        <div key={q.q} className="mt-2 rounded-lg border border-foreground px-3 py-2 text-sm">
          <p className="font-medium">{q.q}</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">{q.options.map((o) => <li key={o.label}><span className="text-foreground">{o.label}</span>{o.desc && ` — ${o.desc}`}</li>)}</ul>
        </div>
      ))}
      {tools.length > 0 && <p className="mt-1.5 font-mono text-xs text-muted-foreground">Used {tools.join(', ')}</p>}
    </article>
  );
});
