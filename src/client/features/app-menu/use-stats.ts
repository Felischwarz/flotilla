import { useCallback, useState } from 'react';
import { api, type Memory, type Usage } from '@/lib/api';

/** Usage and memory, fetched when the menu opens: nobody needs them all day in the top bar. */
export function useStats() {
  const [stats, setStats] = useState<{ usage?: Usage; memory?: Memory }>({});
  const load = useCallback(async () => {
    const [usage, memory] = await Promise.all([api.usage().catch(() => undefined), api.memory().catch(() => undefined)]);
    setStats({ usage, memory });
  }, []);
  return { ...stats, load };
}
