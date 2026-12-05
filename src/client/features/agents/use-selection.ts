import { useEffect, useState } from 'react';
import type { Agent } from '@/lib/api';
import { keyOf } from './agents';

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);

/** Which agent is open. Starts on the most urgent one; j/k and the arrows move it. */
export function useSelection(ordered: Agent[], wide: boolean) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = ordered.find((a) => keyOf(a) === selected) || null;
  const first = ordered[0] ? keyOf(ordered[0]) : null;

  useEffect(() => { if (!selected && first && wide) setSelected(first); }, [selected, first, wide]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step || !ordered.length) return;
      e.preventDefault();
      const at = ordered.findIndex((a) => keyOf(a) === selected);
      setSelected(keyOf(ordered[Math.max(0, Math.min(ordered.length - 1, at + step))]));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ordered, selected]);

  return { current, selected, select: setSelected };
}
