import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Agent } from '@/lib/api';
import { keyOf } from './agents';

/** The fleet, live. The server sends the whole list or only what moved; a
 *  difference is applied only on top of the list it was computed against, and
 *  anything else is answered by asking for the whole list again. */
export function useAgents() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [connected, setConnected] = useState(false);
  const seq = useRef<number | null>(null);

  const reload = useCallback(async () => {
    try {
      const d = await api.agents();
      seq.current = d.seq;
      setAgents(d.agents);
    } catch { /* the stream reconnects and brings the list with it */ }
  }, []);

  useEffect(() => {
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const connect = () => {
      source = new EventSource('/api/events');
      source.onopen = () => setConnected(true);
      source.addEventListener('agents', (e) => {
        seq.current = Number(e.lastEventId) || null;
        setAgents(JSON.parse(e.data) as Agent[]);
      });
      source.addEventListener('agents-delta', (e) => {
        const next = Number(e.lastEventId);
        if (seq.current === null || next !== seq.current + 1) { void reload(); return; }
        seq.current = next;
        const delta = JSON.parse(e.data) as { changed: Agent[]; gone: string[] };
        setAgents((old) => {
          const byKey = new Map(old.map((a) => [keyOf(a), a]));
          for (const key of delta.gone) byKey.delete(key);
          for (const a of delta.changed) byKey.set(keyOf(a), a);
          return [...byKey.values()];
        });
      });
      source.onerror = () => {
        setConnected(false);
        source?.close();
        if (!closed) retry = setTimeout(connect, 2000);
      };
    };

    void reload();
    connect();
    return () => { closed = true; clearTimeout(retry); source?.close(); };
  }, [reload]);

  return { agents, connected, reload };
}
