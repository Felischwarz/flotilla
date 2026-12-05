import { useEffect, useRef } from 'react';
import type { TranscriptEvent } from '@/api/client';
import { isWorthShowing, Message } from './message';
import { useTranscript } from './use-transcript';

const isPartOfConversation = (event: TranscriptEvent) =>
  !event.sidechain &&
  (event.role === 'assistant' || (event.role === 'user' && event.prompt === true)) &&
  isWorthShowing(event);

export function Conversation({ sessionId }: { sessionId: string | null }) {
  const { events, loading } = useTranscript(sessionId);
  const scrollArea = useRef<HTMLDivElement>(null);
  const isFollowingLatest = useRef(true);
  const shown = events.filter(isPartOfConversation);

  useEffect(() => {
    isFollowingLatest.current = true;
  }, [sessionId]);

  useEffect(() => {
    if (isFollowingLatest.current) scrollArea.current?.scrollTo({ top: scrollArea.current.scrollHeight });
  }, [shown.length, sessionId]);

  const onScroll = () => {
    const el = scrollArea.current;
    if (el) isFollowingLatest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  return (
    <div
      ref={scrollArea}
      onScroll={onScroll}
      role="log"
      aria-label="Conversation"
      className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        {shown.map((event, i) => (
          <Message key={event.uuid || i} event={event} />
        ))}
        {shown.length === 0 && (
          <p className="text-sm text-muted-foreground">{loading ? 'Loading…' : 'No conversation yet.'}</p>
        )}
      </div>
    </div>
  );
}
