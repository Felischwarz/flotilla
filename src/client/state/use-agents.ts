import { useCallback, useEffect, useRef, useState } from 'react';
import { api, openAgentsFeed, type Agent } from '@/api/client';
import { agentKey } from './agent-helpers';

export function useAgents() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [connected, setConnected] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const seq = useRef<number | null>(null);

  const reload = useCallback(async () => {
    try {
      const d = await api.agents();
      seq.current = d.seq;
      setAgents(d.agents);
      setLoaded(true);
    } catch {}
  }, []);

  useEffect(() => {
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const connect = () => {
      source = openAgentsFeed({
        onOpen: () => setConnected(true),
        onAgents: (list, nextSeq) => {
          seq.current = nextSeq;
          setAgents(list);
          setLoaded(true);
        },
        onDelta: (delta, nextSeq) => {
          if (seq.current === null || nextSeq !== seq.current + 1) {
            void reload();
            return;
          }
          seq.current = nextSeq;
          setAgents((old) => {
            const byKey = new Map(old.map((a) => [agentKey(a), a]));
            for (const key of delta.gone) byKey.delete(key);
            for (const a of delta.changed) byKey.set(agentKey(a), a);
            return [...byKey.values()];
          });
        },
        onError: () => {
          setConnected(false);
          source?.close();
          if (!closed) retry = setTimeout(connect, 2000);
        },
      });
    };

    void reload();
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      source?.close();
    };
  }, [reload]);

  return { agents, loaded, connected, reload };
}
