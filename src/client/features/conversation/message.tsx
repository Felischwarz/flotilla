import { memo } from 'react';
import type { AskQuestion, TranscriptEvent } from '@/api/client';
import { Markdown } from './markdown';

export const messageText = (event: TranscriptEvent) =>
  event.blocks.flatMap((b) => (b.t === 'text' ? [b.text] : [])).join('\n\n');

const toolCallsIn = (event: TranscriptEvent) => event.blocks.flatMap((b) => (b.t === 'tool_use' ? [b] : []));
const questionsIn = (event: TranscriptEvent) => toolCallsIn(event).flatMap((b) => b.ask || []);
const planIn = (event: TranscriptEvent) => toolCallsIn(event).map((b) => b.plan).find(Boolean) || '';

export const isWorthShowing = (event: TranscriptEvent) =>
  messageText(event) !== '' || questionsIn(event).length > 0 || planIn(event) !== '';

function PlanCard({ plan }: { plan: string }) {
  return (
    <div className="mt-2 rounded-lg border px-3 py-2">
      <p className="text-xs font-medium text-muted-foreground">Plan</p>
      <Markdown>{plan}</Markdown>
    </div>
  );
}

function QuestionCard({ question }: { question: AskQuestion }) {
  return (
    <div className="mt-2 rounded-lg border border-foreground px-3 py-2 text-sm">
      <p className="font-medium">{question.q}</p>
      <ul className="mt-1 list-disc pl-5 text-muted-foreground">
        {question.options.map((option) => (
          <li key={option.label}>
            <span className="text-foreground">{option.label}</span>
            {option.desc && ` — ${option.desc}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

export const Message = memo(function Message({ event }: { event: TranscriptEvent }) {
  const mine = event.role === 'user';
  const text = messageText(event);
  const plan = planIn(event);
  return (
    <article className={mine ? 'self-end rounded-xl border bg-muted px-4 py-2.5' : undefined}>
      <h3 className="sr-only">{mine ? 'You' : 'Claude'}</h3>
      {text && <Markdown>{text}</Markdown>}
      {plan && <PlanCard plan={plan} />}
      {questionsIn(event).map((question) => (
        <QuestionCard key={question.q} question={question} />
      ))}
    </article>
  );
});
