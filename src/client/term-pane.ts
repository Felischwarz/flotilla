import { el } from './dom.ts';
import { findAgent } from './format.ts';
import { colorOf, patClass } from './identity.ts';
import { locate, showPane, LAYOUT, saveLayout, revealPane, pruneCols, closePane } from './layout.ts';
import { renderPanes } from './panes.ts';
import { autoGrow } from './drafts.ts';
import { openTerm } from './terminal.ts';
import { PD } from './state.ts';

/* A compose pane is a pane like any other: it lives in the layout, so it keeps
   its place across a reload, and you can leave it half-written while you work
   on other agents. It only becomes a real agent when you press Start. */
export const isCompose = (k: unknown) => typeof k === 'string' && k.startsWith('new:');

/* A TERMINAL IS A PANE. It used to live in a strip at the bottom of its agent's
   pane — the one spot in the layout you cannot give more room to. As a pane it
   sits beside the conversation, drags wider, moves between columns, and can be
   stacked back under its agent, which is what the old bottom strip was minus
   the ability to resize it.

   The xterm and its socket stay on the AGENT's state: Reply, Insert and the
   arm/send flow all reach for `st.ws` / `st.term` there, and none of them
   should care where the thing is drawn. Only the DOM node moves. */
export const isTerm = (k: unknown) => typeof k === 'string' && k.startsWith('term:');
export const agentOfTerm = (k: string) => (isTerm(k) ? k.slice(5) : null);
export const termKey = (k: string) => 'term:' + k;
export function termHostOf(key: string) {
  const st = PD.get(key); if (!st) return null;
  return PD.get(termKey(key))?.host || st.termHost;
}
/* One place decides where the terminal is drawn and what the empty states say,
   so "undock", "dock", a re-render and a fresh attach cannot disagree. */
export function mountTerm(agentKey: string) {
  const st = PD.get(agentKey); if (!st) return;
  const out = PD.get(termKey(agentKey));
  const host = out?.host || st.termHost;
  if (st.termWrap) st.termWrap.hidden = Boolean(out) || !st.term;
  const node = st.term?.element;
  const reparented = Boolean(node && node.parentElement !== host);
  if (reparented && host && node) host.appendChild(node);
  if (out?.empty) { out.empty.hidden = Boolean(st.term); out.paint?.(); }
  /* A fit() MEASURES the terminal against its box, which is a forced layout —
     and a terminal that is still in the same box cannot get a different answer.
     The box itself says when it changed (see termWatch), so the only fit left
     here is the one after a move. */
  if (reparented) fitTerm(agentKey);
}
/* One place asks the xterm to re-measure, and it refuses on a box with no size
   — a hidden strip is 0 x 0, and a fit against that proposes nonsense. */
function fitTerm(agentKey: string) {
  const st = PD.get(agentKey); if (!st?.term) return;
  const host = st.term.element?.parentElement;
  if (!host || !host.clientWidth || !host.clientHeight) return;
  try { st.fit?.fit(); } catch {}
}
export function undockTerm(agentKey: string) {
  const tk = termKey(agentKey);
  if (locate(tk)) { showPane(tk); return; }
  const at = locate(agentKey);
  // its own column, immediately right of the conversation it belongs to
  LAYOUT.cols.splice(at ? at.ci + 1 : LAYOUT.cols.length, 0, { w: 1, panes: [{ key: tk, h: 1 }] });
  renderPanes(); saveLayout();
  mountTerm(agentKey);
  requestAnimationFrame(() => revealPane(tk));
}
function dockTerm(agentKey: string) {
  const tk = termKey(agentKey), at = locate(tk);
  if (!at) return;
  // NOT closePane: that disposes the pane, and disposing a terminal pane kills
  // the terminal. Docking must keep the session and only move the box.
  LAYOUT.cols[at.ci].panes.splice(at.pi, 1); pruneCols();
  PD.delete(tk);
  renderPanes(); saveLayout();
  mountTerm(agentKey);
}

export function buildTermPane(key: string) {
  const agentKey = agentOfTerm(key) ?? '';
  const root = el('div', 'pane-col term'); root.dataset.key = key;
  const head = el('div', 'pane-head');
  const line1 = el('div', 'ph-line');
  line1.appendChild(el('span', 'state-chip termchip', 'Terminal'));
  const title = el('div', 'ph-title', '');
  line1.appendChild(title);
  const dock = el('button', 'ph-ico', '⇲');
  dock.title = 'Put it back under the conversation';
  dock.onclick = () => dockTerm(agentKey);
  line1.appendChild(dock);
  const close = el('button', 'ph-close', '✕');
  close.title = 'Close the terminal. Detaching never stops the session.';
  close.onclick = () => closePane(key);
  line1.appendChild(close);
  head.appendChild(line1);
  const line2 = el('div', 'ph-line2');
  const sub = el('span', 'ph-sub', '');
  line2.appendChild(sub);
  head.appendChild(line2);

  const host = el('div', 'termhost');
  host.dataset.termkey = agentKey;
  termWatch.observe(host);
  const empty = el('div', 'term-empty');
  const attach = el('button', 'btn primary small', 'Attach');
  attach.onclick = () => openTerm(agentKey);
  empty.append(el('div', 'term-emptytext', 'Not attached.'), attach);
  root.append(head, host, empty);

  const paint = () => {
    const a = findAgent(agentKey);
    title.textContent = a?.name || a?.id || agentKey;
    sub.textContent = a?.id ? `claude attach ${a.id}` : 'session gone';
    root.style.setProperty('--c', a ? colorOf(a) : '#7a8494');
    if (a) root.classList.add(patClass(a));
  };
  paint();
  PD.set(key, { root, host, empty, paint });
  return root;
}

/* THE BOX SAYS WHEN THE TERMINAL HAS TO BE RE-MEASURED. It used to be asked on
   every pane pass — a forced layout per terminal, 1.5 seconds apart, for an
   answer that only changes when something actually resizes. */
export const termWatch = new ResizeObserver((entries) => {
  for (const e of entries) fitTerm((e.target as HTMLElement).dataset.termkey ?? '');
});

export const tightWatch = new ResizeObserver((entries) => {
  for (const e of entries) {
    const w = e.contentRect.width, h = e.contentRect.height;
    const narrow = w < 520, vnarrow = w < 430;
    if (e.target.classList.contains('narrow') !== narrow) e.target.classList.toggle('narrow', narrow);
    if (e.target.classList.contains('vnarrow') !== vnarrow) e.target.classList.toggle('vnarrow', vnarrow);
    const tight = h < 380;
    if (e.target.classList.contains('tight') === tight) continue;
    e.target.classList.toggle('tight', tight);
    const ta = e.target.querySelector<HTMLTextAreaElement>('.pane-draft textarea');
    if (ta) autoGrow(ta);
  }
});
