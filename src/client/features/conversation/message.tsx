import { memo } from 'react';
import type { TranscriptEvent } from '@/lib/api';
import { Markdown } from './markdown';
import { PlanCard } from './plan-card';
import { QuestionCard } from './question-card';

export const messageText = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'text' ? [b.text] : [])).join('\n\n');
const toolCallsIn = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'tool_use' ? [b] : []));
const questionsIn = (event: TranscriptEvent) => toolCallsIn(event).flatMap((b) => b.ask || []);
const planIn = (event: TranscriptEvent) => toolCallsIn(event).map((b) => b.plan).find(Boolean) || '';

export const isWorthShowing = (event: TranscriptEvent) => messageText(event) !== '' || questionsIn(event).length > 0 || planIn(event) !== '';

export const Message = memo(function Message({ event }: { event: TranscriptEvent }) {
  const mine = event.role === 'user';
  const text = messageText(event);
  const plan = planIn(event);
  return (
    <article className={mine ? 'self-end rounded-xl border bg-muted px-4 py-2.5' : undefined}>
      <h3 className="sr-only">{mine ? 'You' : 'Claude'}</h3>
      {text && <Markdown>{text}</Markdown>}
      {plan && <PlanCard plan={plan} />}
      {questionsIn(event).map((question) => <QuestionCard key={question.q} question={question} />)}
    </article>
  );
});
