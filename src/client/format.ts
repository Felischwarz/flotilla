import { el } from './dom.ts';
import { AGENTS } from './state.ts';
import type { Agent } from './types.ts';

export function dotsEl() { const w = el('span', 'dots'); for (let i = 0; i < 3; i++) w.appendChild(el('span')); return w; }

export function ago(t: number | string | null | undefined) {
  if (!t) return '';
  const ms = Date.now() - (typeof t === 'number' ? t : Date.parse(t));
  if (!isFinite(ms) || ms < 0) return '';
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60); if (m < 60) return m + 'm';
  const h = Math.floor(m / 60); if (h < 24) return h + 'h';
  return Math.floor(h / 24) + 'd';
}
export const short = (p: string | null | undefined) => !p ? '' : p.replace(/^\/Users\/[^/]+\//, '~/');
export const keyOf = (a: Agent) => a.id || ('sess:' + a.sessionId);
export const findAgent = (k: string) => AGENTS.find((a) => keyOf(a) === k) || null;
