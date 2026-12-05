import { useEffect, useState } from 'react';
import { api, type TranscriptEvent } from '@/lib/api';

/** One conversation: read whole once, then only what was appended. */
export function useTranscript(sessionId: string | null) {
  const [events, setEvents] = useState<TranscriptEvent[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setEvents([]);
    setLoading(false);
    if (!sessionId) return;
    let live = true;
    let offset = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = new Set<string>();
    const isNew = (e: TranscriptEvent) => {
      if (!e.uuid) return true;
      if (seen.has(e.uuid)) return false;
      seen.add(e.uuid);
      return true;
    };

    const tail = async () => {
      try {
        const page = await api.transcript(sessionId, offset || undefined);
        if (!live) return;
        offset = page.offset || offset;
        const fresh = (page.events || []).filter(isNew);
        if (fresh.length) setEvents((old) => [...old, ...fresh]);
      } catch { /* the next tick asks again */ }
      if (!live) return;
      setLoading(false);
      timer = setTimeout(tail, document.hidden ? 8000 : 2000);
    };

    setLoading(true);
    void tail();
    return () => { live = false; clearTimeout(timer); };
  }, [sessionId]);

  return { events, loading };
}
