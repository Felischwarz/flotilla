import { $, el } from './dom.ts';
import { scheduleList } from './schedule.ts';
import { applyOverrides } from './marks.ts';
import { keyOf } from './format.ts';
import { detectTransitions } from './transitions.ts';
import { paneKeys } from './layout.ts';
import { isCompose, isTerm, termKey } from './term-pane.ts';
import { paneSeen, updatePane } from './panes.ts';
import { setLastAgentsAt } from './live.ts';
import { AGENTS, PD, setAgents } from './state.ts';
import type { Agent, CommandResult } from './types.ts';

/* ---------------------------------------------------------------- actions */
export function logCmd(r: CommandResult) {
  $('#cmdlog').hidden = false;
  const line = el('div', 'cmdline');
  line.appendChild(Object.assign(el('div', 'c'), { textContent: '$ ' + r.cmd }));
  const out = (r.stdout || '').trim(); if (out) line.appendChild(Object.assign(el('div', 'o'), { textContent: out.slice(0, 1200) }));
  const err = (r.stderr || '').trim(); if (err) line.appendChild(Object.assign(el('div', r.ok ? 'o' : 'e'), { textContent: err.slice(0, 1200) }));
  $('#cmdlogBody').prepend(line);
}
export async function act(action: string, id: string | null) {
  const r: CommandResult = await (await fetch('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, id }) })).json();
  logCmd(r); refresh();
}
export async function refresh() {
  try {
    const d: { seq?: number | null; agents: Agent[] } = await (await fetch('/api/agents')).json();
    FEED_SEQ = d.seq ?? null;          // a full list is also the way back in step
    applyAgents(d.agents);
    setLastAgentsAt(Date.now());
  } catch {}
}
/* THE FEED IS A DIFFERENCE, and a difference is only meaningful against the
   base it was computed from. `FEED_SEQ` is that base; anything that does not
   follow it exactly is not merged, it is re-fetched. */
export let FEED_SEQ: number | null = null;
export function setFeedSeq(v: number | null) { FEED_SEQ = v; return v; }
export function applyDelta(changed: Agent[], gone: string[]) {
  const at = new Map<string, number>(AGENTS.map((a, i): [string, number] => [keyOf(a), i]));
  for (const a of changed) {
    const i = at.get(keyOf(a));
    if (i === undefined) { at.set(keyOf(a), AGENTS.length); AGENTS.push(a); }
    else AGENTS[i] = a;
  }
  if (gone?.length) { const g = new Set(gone); setAgents(AGENTS.filter((a) => !g.has(keyOf(a)))); }
  applyAgents(AGENTS);
}
export function applyAgents(agents: Agent[]) {
  setAgents(applyOverrides(agents));
  detectTransitions();
  scheduleList();
  // Only what is on the screen — the rest catches up when it scrolls in.
  for (const k of paneKeys()) if (!isCompose(k) && !isTerm(k) && paneSeen(k)) { updatePane(k); PD.get(termKey(k))?.paint?.(); }
}
