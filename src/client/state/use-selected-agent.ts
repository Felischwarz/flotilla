import { useEffect, useState } from 'react';
import type { Agent } from '@/api/client';
import { agentKey } from './agent-helpers';

const isHandledElsewhere = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) ||
    target.closest('[role="menu"],[role="dialog"],[role="listbox"]') !== null);

export function useSelectedAgent(agentsInListOrder: Agent[], agentsMatchingSearch: Agent[], isWideWindow: boolean) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = agentsInListOrder.find((a) => agentKey(a) === selected) || null;
  const first = agentsInListOrder[0] ? agentKey(agentsInListOrder[0]) : null;

  useEffect(() => {
    if (!current && first && isWideWindow) setSelected(first);
  }, [current, first, isWideWindow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isHandledElsewhere(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.key === 'j' ? 1 : e.key === 'k' ? -1 : 0;
      if (!step || !agentsMatchingSearch.length) return;
      e.preventDefault();
      const at = agentsMatchingSearch.findIndex((a) => agentKey(a) === selected);
      setSelected(agentKey(agentsMatchingSearch[Math.max(0, Math.min(agentsMatchingSearch.length - 1, at + step))]));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [agentsMatchingSearch, selected]);

  return { current, selected, select: setSelected };
}
