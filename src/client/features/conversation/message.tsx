import { memo } from 'react';
import type { TranscriptEvent } from '@/lib/api';
import { Markdown } from './markdown';
import { PlanCard } from './plan-card';
import { QuestionCard } from './question-card';

export const textOf = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'text' ? [b.text] : [])).join('\n\n');
const toolBlocks = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'tool_use' ? [b] : []));
const questionsOf = (event: TranscriptEvent) => toolBlocks(event).flatMap((b) => b.ask || []);
const planOf = (event: TranscriptEvent) => toolBlocks(event).map((b) => b.plan).find(Boolean) || '';
/** Worth showing: it says something, asks something, or proposes a plan. Bare tool calls are not. */
export const hasWords = (event: TranscriptEvent) => textOf(event) !== '' || questionsOf(event).length > 0 || planOf(event) !== '';

/** One turn: your prompt as a bubble, Claude's answer as plain text. */
export const Message = memo(function Message({ event }: { event: TranscriptEvent }) {
  const mine = event.role === 'user';
  const text = textOf(event);
  const plan = planOf(event);
  return (
    <article className={mine ? 'self-end rounded-xl border bg-muted px-4 py-2.5' : undefined}>
      <h3 className="sr-only">{mine ? 'You' : 'Claude'}</h3>
      {text && <Markdown>{text}</Markdown>}
      {plan && <PlanCard plan={plan} />}
      {questionsOf(event).map((question) => <QuestionCard key={question.q} question={question} />)}
    </article>
  );
});
