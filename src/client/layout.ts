import type { ComposeConfig, Layout } from './types.ts';
import { WS, TAB_ID } from './workspace.ts';
import { setFocus, scheduleList } from './schedule.ts';
import { markRead } from './marks.ts';
import { keyOf } from './format.ts';
import { isCompose, isTerm, agentOfTerm } from './term-pane.ts';
import { renderPanes, catchUpPane, paneWatch } from './panes.ts';
import { closeTerm } from './terminal.ts';
import { AGENTS, PD, FOCUSED, setFocused } from './state.ts';

/* ------------------------------------------------------------- workspace */
/* The arrangement is a list of COLUMNS, each holding a vertical stack of panes
   — the same shape VS Code uses for editor groups. Left/right moves a pane
   between columns, up/down moves it inside one, and every divider is draggable.
   The whole thing is persisted per workspace (`WS`, see the top of the file),
   so a reload lands on the same desk. */
export let LAYOUT: Layout = { cols: [] };
export function setLayout(v: Layout) { LAYOUT = v; return v; }
let layoutT: ReturnType<typeof setTimeout> | undefined;
/* NOTHING IS SAVED BEFORE THE DESK WAS LOADED. A page that could not read its
   layout starts with an empty one — and the first pane you opened used to post
   that empty desk over the real one, 494 panes gone for one click. */
export let LAYOUT_READY = false;
export function setLayoutReady(v: boolean) { LAYOUT_READY = v; return v; }
const layoutBody = () => JSON.stringify({ name: WS, layout: LAYOUT, from: TAB_ID });
export function saveLayout() {
  if (!LAYOUT_READY) return;
  clearTimeout(layoutT);
  layoutT = setTimeout(postLayout, 300);
}
async function postLayout() {
  layoutT = undefined;
  try {
    const r = await fetch('/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json' }, body: layoutBody() });
    if (!r.ok) throw new Error(String(r.status));
  } catch {
    // the server is restarting: the desk in memory is the newest one, keep trying
    clearTimeout(layoutT);
    layoutT = setTimeout(postLayout, 2000);
  }
}
/* Closing the tab inside the 300 ms debounce must not lose the last move. */
addEventListener('pagehide', () => {
  if (!layoutT || !LAYOUT_READY) return;
  clearTimeout(layoutT); layoutT = undefined;
  try { navigator.sendBeacon('/api/workspace', new Blob([layoutBody()], { type: 'application/json' })); } catch {}
});
interface SavedLayout {
  cols?: { w?: number; panes?: { key: string; h?: number; compose?: ComposeConfig }[] }[];
}
/** The server rules on what a stored desk may contain. Used on load AND when
 *  another window of the same workspace changed it. Agent panes whose agent is
 *  gone are dropped — but only against a list that actually LOADED: an empty
 *  agent list is a failed request, not a fleet with nobody in it. */
export function sanitizeLayout(saved: SavedLayout | null | undefined) {
  const alive = new Set(AGENTS.map(keyOf));
  const known = (k: string) => !AGENTS.length || alive.has(k);
  return { cols: (saved?.cols || [])
    .map((c) => ({
      w: c.w || 1,
      // a half-written compose pane has no agent behind it yet and must
      // survive the reload anyway — that is the entire point of it
      panes: (c.panes || [])
        .filter((p) => isCompose(p.key) || known(p.key)
          || (isTerm(p.key) && known(agentOfTerm(p.key)!)))
        .map((p) => (isCompose(p.key) ? { key: p.key, h: p.h || 1, compose: p.compose } : { key: p.key, h: p.h || 1 })),
    }))
    .filter((c) => c.panes.length) };
}
interface LayoutMsg { name?: string; from?: string; layout?: SavedLayout }
/** Another window of this workspace saved its desk. Take it — unless this
 *  window has its own change on the way, which is newer and wins anyway. */
export function adoptLayout(msg: LayoutMsg | null | undefined) {
  if (!LAYOUT_READY || msg?.name !== WS || msg.from === TAB_ID || layoutT) return;
  LAYOUT = sanitizeLayout(msg.layout);
  renderPanes();
}
export const paneKeys = () => LAYOUT.cols.flatMap((c) => c.panes.map((p) => p.key));
export function locate(key: string) {
  for (let ci = 0; ci < LAYOUT.cols.length; ci++) {
    const pi = LAYOUT.cols[ci].panes.findIndex((p) => p.key === key);
    if (pi >= 0) return { ci, pi };
  }
  return null;
}
export function pruneCols() { LAYOUT.cols = LAYOUT.cols.filter((c) => c.panes.length); }


/* "Which of these eight windows is it?" — the row can point, but only the pane
   itself can prove it. Two scrollers are in play (the strip scrolls sideways, a
   column scrolls down); `scrollIntoView` walks both, which is why this is not
   done by hand. Then flash it, because eight panes look alike from two metres. */
export function revealPane(key: string) {
  const st = PD.get(key);
  const root = st?.root;
  if (!st || !root) return;
  root.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  root.classList.remove('found');
  void root.offsetWidth;          // restart the animation if it is still running
  root.classList.add('found');
  clearTimeout(st.foundT);
  st.foundT = setTimeout(() => root.classList.remove('found'), 1700);
}
/* The one thing the row click cannot do: it is a toggle, so on an open agent it
   CLOSES the pane. This always ends the same way — the pane on screen, lit. */
export function showPane(key: string) {
  if (!locate(key)) { openPane(key); return; }   // openPane reveals it itself
  markRead(key);                                  // going to look at it is reading it
  setFocus(key);
  revealPane(key);
  /* A pane you asked for is fresh BEFORE it finishes scrolling into view. The
     observer would get there too, one frame later — this is the same work, just
     not a frame behind the gesture that asked for it. */
  catchUpPane(key);
}

function openPane(key: string) {
  markRead(key);
  if (locate(key)) { setFocus(key); revealPane(key); return; }
  // A new agent gets its own column: side by side is the default, never stacked
  // into rows behind your back.
  LAYOUT.cols.push({ w: 1, panes: [{ key, h: 1 }] });
  setFocus(key);
  /* The pane pass runs NOW, not on the next frame — it is the thing you asked
     for, and it now builds exactly one pane instead of rebuilding the strip.
     The list pass is the bookkeeping and waits for the frame. */
  renderPanes(); scheduleList(); saveLayout();
  catchUpPane(key);                 // the pane you asked for, drawn in this frame
  // A fresh pane is appended at the far right, which on a full strip is off
  // screen — opening something and seeing nothing happen is the same bug as not
  // being able to find it. rAF so the node has a layout box to scroll to.
  requestAnimationFrame(() => revealPane(key));
}
export function closePane(key: string) {
  const at = locate(key);
  if (at) { LAYOUT.cols[at.ci].panes.splice(at.pi, 1); pruneCols(); }
  /* TAKE THE NODE OUT BY HAND, FIRST. Everything else here — the reconcile, the
     list, the save, throwing away an xterm — is bookkeeping that the browser
     must not have to finish before it can show you that the pane is gone.
     Measured before this line existed: 600ms of frozen UI per ✕. */
  const st = PD.get(key);
  try { st?.root?.remove(); } catch {}
  disposePane(key);
  /* The pane pass is the other half of the same answer — an emptied column has
     to go in this frame too, or the remaining panes resize twice. It is allowed
     to be synchronous because it no longer READS anything: nothing moved, so it
     is a handful of pointer comparisons and a style write. The list is the only
     thing here that is genuinely bookkeeping. */
  renderPanes(); scheduleList(); saveLayout();
}
export function disposePane(key: string) {
  if (FOCUSED === key) setFocused(null);
  // The observer holds its targets, so a pane that is gone has to be dropped
  // here or the node — and the whole transcript under it — is never collected.
  const root = PD.get(key)?.root;
  if (root) paneWatch.unobserve(root);
  if (isTerm(key)) {
    // closing the terminal's pane closes the terminal — but never the session
    PD.delete(key);
    const ak = agentOfTerm(key)!;
    if (PD.get(ak)) closeTerm(ak);
    return;
  }
  const p = PD.get(key);
  // The map entry goes NOW, because paneKeys/PD have to agree with the layout
  // from this line on. Tearing down an xterm with 4000 lines of scrollback is
  // the slow half and nobody is waiting for it — it happens after the frame.
  PD.delete(key);
  if (p) setTimeout(() => { try { p.ws?.close(); } catch {} try { p.term?.dispose(); } catch {} }, 0);
}

export function movePane(key: string, dir: 'left' | 'right' | 'up' | 'down') {
  const at = locate(key); if (!at) return;
  const col = LAYOUT.cols[at.ci];
  const [item] = col.panes.splice(at.pi, 1);
  if (dir === 'up' || dir === 'down') {
    const to = Math.max(0, Math.min(col.panes.length, at.pi + (dir === 'down' ? 1 : -1)));
    col.panes.splice(to, 0, item);
  } else {
    const step = dir === 'right' ? 1 : -1;
    let ci = at.ci + step;
    if (ci < 0) { LAYOUT.cols.unshift({ w: col.w, panes: [] }); ci = 0; }
    else if (ci >= LAYOUT.cols.length) { LAYOUT.cols.push({ w: col.w, panes: [] }); ci = LAYOUT.cols.length - 1; }
    LAYOUT.cols[ci].panes.push(item);
  }
  pruneCols();
  renderPanes(); saveLayout();
}
