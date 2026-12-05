import { Check, Circle, CircleAlert, LoaderCircle, Square, X } from 'lucide-react';
import type { AgentStatus } from '@/api/client';
import { cn } from '@/lib/utils';
import { statusLabel } from '@/state/agent-helpers';

const ICON = {
  needs: CircleAlert,
  failed: X,
  working: LoaderCircle,
  done: Check,
  idle: Circle,
  stopped: Square,
};

export function StatusIcon({
  status,
  decorative,
  className,
}: {
  status: AgentStatus;
  decorative?: boolean;
  className?: string;
}) {
  const Icon = ICON[status];
  const urgent = status === 'needs' || status === 'failed';
  return (
    <Icon
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative}
      aria-label={decorative ? undefined : statusLabel(status)}
      className={cn(
        'size-3.5 shrink-0',
        urgent ? 'text-foreground' : 'text-muted-foreground',
        status === 'working' && 'motion-safe:animate-spin',
        className,
      )}
    />
  );
}
