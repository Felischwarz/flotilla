import { useEffect, useRef } from 'react';
import type { TranscriptEvent } from '@/lib/api';
import { Message, textOf, toolsOf } from './message';
import { useTranscript } from './use-transcript';

/** Words only: your prompts and Claude's answers. Tool results, thinking and subagent turns are left out. */
const isShown = (event: TranscriptEvent) =>
  !event.sidechain
  && (event.role === 'assistant' || (event.role === 'user' && event.prompt === true))
  && (textOf(event) !== '' || toolsOf(event).length > 0);

export function Conversation({ sessionId }: { sessionId: string | null }) {
  const { events, loading } = useTranscript(sessionId);
  const end = useRef<HTMLDivElement>(null);
  const shown = events.filter(isShown);

  // Open at the latest message, and stay there as new ones arrive.
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [shown.length, sessionId]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5" aria-live="polite">
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        {shown.map((event, i) => <Message key={event.uuid || i} event={event} />)}
        {shown.length === 0 && <p className="text-sm text-muted-foreground">{loading ? 'Loading…' : 'No conversation yet.'}</p>}
        <div ref={end} />
      </div>
    </div>
  );
}
