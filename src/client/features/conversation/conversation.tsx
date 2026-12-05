import { useEffect, useRef } from 'react';
import type { TranscriptEvent } from '@/lib/api';
import { hasWords, Message } from './message';
import { useTranscript } from './use-transcript';

/** Words only: your prompts and Claude's answers. Tool calls, their results, thinking and subagent turns are left out. */
const isShown = (event: TranscriptEvent) =>
  !event.sidechain
  && (event.role === 'assistant' || (event.role === 'user' && event.prompt === true))
  && hasWords(event);

export function Conversation({ sessionId }: { sessionId: string | null }) {
  const { events, loading } = useTranscript(sessionId);
  const pane = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const shown = events.filter(isShown);

  // Open at the latest message and follow new ones, unless you scrolled up to read.
  useEffect(() => { atEnd.current = true; }, [sessionId]);
  useEffect(() => { if (atEnd.current) pane.current?.scrollTo({ top: pane.current.scrollHeight }); }, [shown.length, sessionId]);
  const onScroll = () => {
    const el = pane.current;
    if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  return (
    <div ref={pane} onScroll={onScroll} role="log" aria-label="Conversation" className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        {shown.map((event, i) => <Message key={event.uuid || i} event={event} />)}
        {shown.length === 0 && <p className="text-sm text-muted-foreground">{loading ? 'Loading…' : 'No conversation yet.'}</p>}
      </div>
    </div>
  );
}
