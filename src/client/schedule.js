import { renderList, patchRow } from './list.js';
import { renderPanes } from './panes.js';
import { FOCUSED, setFocused } from './state.js';

/* ONE PASS PER FRAME — AND THE CLICK GOES FIRST.

   The two expensive passes (the sidebar and the pane strip) used to be called
   straight out of every event that could change them: a keystroke in a draft
   box, a pointerdown in a pane, every agents payload, every click on a row.
   Measured on this fleet — 516 agents, 430 rows, 6 panes — a list pass is 13ms
   of script plus the style and layout the browser then owes for it, and a pane
   pass was 420ms. Three events in one frame paid for all three passes.

   Nothing runs a pass any more; everything ASKS for one. The frame collapses
   them into a single pass, and — this is the half that was actually being
   complained about — the browser gets to paint the result of your click before
   any of it runs. The action is instant, the bookkeeping follows it. */
let listQueued = false, panesQueued = false;
export function scheduleList() {
  if (listQueued) return;
  listQueued = true;
  requestAnimationFrame(() => { listQueued = false; renderList(); });
}
function schedulePanes() {
  if (panesQueued) return;
  panesQueued = true;
  requestAnimationFrame(() => { panesQueued = false; renderPanes(); });
}

/* Moving the cursor from one pane to another changes exactly TWO rows: the one
   losing the focus ring and the one getting it. Repainting 430 rows to move a
   border was 13ms plus a full style recalculation on every click into a pane. */
export function setFocus(key) {
  if (FOCUSED === key) return;
  const was = FOCUSED;
  setFocused(key);
  if (was) patchRow(was);
  if (key) patchRow(key);
}
