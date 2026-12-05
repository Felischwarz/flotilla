import { Markdown } from './markdown';

/** A plan the agent wants approved before it carries on. */
export function PlanCard({ plan }: { plan: string }) {
  return (
    <div className="mt-2 rounded-lg border px-3 py-2">
      <p className="text-xs font-medium text-muted-foreground">Plan for your approval</p>
      <Markdown>{plan}</Markdown>
    </div>
  );
}
