import { Check, Circle, CircleAlert, LoaderCircle, Square, X } from 'lucide-react';
import type { Lane } from '@/lib/api';
import { laneLabel } from './agents';
import { cn } from '@/lib/utils';

const ICON = { needs: CircleAlert, failed: X, working: LoaderCircle, done: Check, idle: Circle, stopped: Square };

/** State is a shape plus its word, never a colour and never the shape alone. */
/** `decorative` when the word is written right beside it, so it is not read out twice. */
export function StateIcon({ lane, decorative, className }: { lane: Lane; decorative?: boolean; className?: string }) {
  const Icon = ICON[lane];
  const urgent = lane === 'needs' || lane === 'failed';
  return (
    <Icon
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative}
      aria-label={decorative ? undefined : laneLabel(lane)}
      className={cn('size-3.5 shrink-0', urgent ? 'text-foreground' : 'text-muted-foreground',
        lane === 'working' && 'motion-safe:animate-spin', className)}
    />
  );
}

