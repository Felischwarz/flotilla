import { useEffect, useState } from 'react';
import type { Agent } from '@/lib/api';
import { keyOf } from './agents';

/** Keys that belong to something else: a field being typed in, or an open menu, dialog or select. */
const isElsewhere = (target: EventTarget | null) =>
  target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest('[role="menu"],[role="dialog"],[role="listbox"]') !== null);

/** Which agent is open. Starts on the most urgent one; j/k and the arrows move it. */
export function useSelection(ordered: Agent[], listed: Agent[], wide: boolean) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = ordered.find((a) => keyOf(a) === selected) || null;
  const first = ordered[0] ? keyOf(ordered[0]) : null;

  // Nothing open (at the start, or because the open one was archived or deleted): open the most urgent.
  useEffect(() => { if (!current && first && wide) setSelected(first); }, [current, first, wide]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isElsewhere(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step || !listed.length) return;
      e.preventDefault();
      const at = listed.findIndex((a) => keyOf(a) === selected);
      setSelected(keyOf(listed[Math.max(0, Math.min(listed.length - 1, at + step))]));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listed, selected]);

  return { current, selected, select: setSelected };
}
