import type { AskOption, AskQuestion } from '../../../shared/types.ts';

function Option({ option }: { option: AskOption }) {
  return <li><span className="text-foreground">{option.label}</span>{option.desc && ` — ${option.desc}`}</li>;
}

/** A question the agent is asking you, with the answers it offered. */
export function QuestionCard({ question }: { question: AskQuestion }) {
  return (
    <div className="mt-2 rounded-lg border border-foreground px-3 py-2 text-sm">
      <p className="font-medium">{question.q}</p>
      <ul className="mt-1 list-disc pl-5 text-muted-foreground">
        {question.options.map((option) => <Option key={option.label} option={option} />)}
      </ul>
    </div>
  );
}
