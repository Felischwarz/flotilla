import { el, $, pinIcon, mailIcon } from './dom.ts';
import { runtimeById } from './runtimes.ts';
import { setFocus } from './schedule.ts';
import { savePrefs } from './prefs.ts';
import { markRead, setPinned, markUnread, TERMINAL, setArchived } from './marks.ts';
import { findAgent, dotsEl, short } from './format.ts';
import { lane, LANES, LANE_LABEL, shellNote } from './lanes.ts';
import { colorOf, patClass } from './identity.ts';
import { activityText, TIMER_TITLE } from './activity.ts';
import { patchRow } from './list.ts';
import { paneKeys, LAYOUT, saveLayout, locate, movePane, closePane } from './layout.ts';
import { isCompose, isTerm, buildTermPane, mountTerm, agentOfTerm, termWatch, tightWatch, undockTerm } from './term-pane.ts';
import { buildComposePane, maybePrewarm, attachFiles } from './compose.ts';
import { tailPane, atBottom, loadTab, jumpPrompt, applyAnswersOnly, paintNav, paintFoot } from './transcript.ts';
import { drafts, setDraft, autoGrow, paintHistHint, recallHistory, setDraftText } from './drafts.ts';
import { logCmd, act } from './actions.ts';
import { sendSessionCommand, disarm, ensureTerm, insertDraft, sendNow, closeTerm, openTerm } from './terminal.ts';
import { PD, PREFS } from './state.ts';
import type { Agent, CommandResult, Lane, LayoutColumn, PaneState, PaneTab } from './types.ts';

/* RECONCILE, NEVER REBUILD.

   This used to detach every pane, empty `#panes` and append the whole strip
   back in layout order. Moving existing nodes was already the point — that is
   what keeps live terminals and half-typed drafts alive across a rearrange —
   but detaching them all to do it made the browser lay out every transcript in
   every pane from scratch. Measured with six panes open: 420ms, on the click
   path, which is exactly the frozen ✕.

   So the strip is walked the way the sidebar is: take out what is gone, then
   move only the nodes that are in the wrong place. A node that keeps its parent
   keeps its scroll offset, its selection and its focus for free — there is
   nothing to save and nothing to restore. Only a pane that genuinely changes
   column is detached, and only those few pay for it. */
function reconcile(parent: HTMLElement, want: Element[]) {
  const keep = new Set(want);
  for (const n of [...parent.children]) if (!keep.has(n)) n.remove();
  let cur = parent.firstChild;
  for (const n of want) {
    if (cur === n) { cur = cur.nextSibling; continue; }
    parent.insertBefore(n, cur);
  }
}
/* The column boxes and the drag handles are reused by POSITION. A handle's
   listeners close over its own `ci`/`pi` and read LAYOUT at drag time, so the
   index has to be part of the identity — which is exactly what the cache key
   is. Rebuilding them every pass was rebuilding the one thing whose identity
   never changes. */
/* THE COLUMN BOX BELONGS TO THE COLUMN, NOT TO ITS INDEX. Keyed by index this
   was a bug with a measurement: close the pane in column 2 and every column
   behind it shifts down one, so every pane in them found itself "in the wrong
   box", was detached, had its scroll offset read back (a forced layout each)
   and was re-attached — the exact full-strip rebuild this rewrite exists to
   avoid, triggered by the exact click it exists to make instant. The column
   OBJECT survives the splice; the element follows it. */
const COL_EL = new WeakMap<LayoutColumn, HTMLElement>();
function colFor(col: LayoutColumn) {
  let n = COL_EL.get(col);
  if (!n) COL_EL.set(col, n = el('div', 'col'));
  return n;
}
const SPLIT_EL = new Map<string, HTMLDivElement>();
function splitFor(axis: 'h' | 'v', ci: number, pi?: number) {
  const k = axis + ':' + ci + (pi === undefined ? '' : ':' + pi);
  let n = SPLIT_EL.get(k);
  if (!n) { n = makeSplit(axis, ci, pi); SPLIT_EL.set(k, n); }
  return n;
}
let COL_SPACER: HTMLDivElement | null = null;

/* NOT EVERY OPEN PANE IS A PANE YOU CAN SEE. This dashboard gets used with the
   strip scrolled far to one side: measured on the real workspace, 265 panes
   open and about six of them on the screen. Every one of the other 259 was
   still asking the server for its transcript every two seconds (115 requests
   per tick) and still being repainted on every agents payload — work whose
   result nobody could look at, on the thread that owes you your next click.

   The observer says which panes the screen actually shows, with a screen's
   worth of margin on either side so scrolling never arrives at an empty one.
   Nothing is thrown away while a pane is away: it keeps its DOM, its scroll
   position, its draft and its terminal. It only stops being ASKED. The moment
   it comes back into view it catches up in one go — the tail is a byte-offset
   delta, so "everything I missed" costs exactly one request. */
export function paneSeen(key: string) {
  const st = PD.get(key);
  return !st || st.onScreen !== false;        // unknown means yes: never skip on a guess
}
export function catchUpPane(key: string) {
  if (isCompose(key) || isTerm(key)) return;
  updatePane(key);                            // head, lane, foot — cheap and synchronous
  tailPane(key);                              // and whatever the transcript did meanwhile
}
export const paneWatch = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const key = (e.target as HTMLElement).dataset.key;
    if (key === undefined) continue;
    const st = PD.get(key);
    if (!st) continue;
    const was = st.onScreen;
    st.onScreen = e.isIntersecting;
    /* `was !== true` and not `was === false`, because the FIRST callback after
       observe() arrives with no previous answer — and that first callback is
       what fills the panes you can see when a workspace is opened. */
    if (st.onScreen && was !== true) catchUpPane(key);
  }
}, { rootMargin: '400px 800px' });

export function renderPanes() {
  const wrap = $('#panes');
  const keys = paneKeys();
  $('#empty').hidden = keys.length > 0;
  wrap.hidden = keys.length === 0;

  // Build only what does not exist yet — and only those get the first paint of
  // their chrome. The others are already right and are repainted by the feed.
  const fresh: string[] = [];
  for (const k of keys) {
    if (PD.get(k)) continue;
    if (isCompose(k)) buildComposePane(k);
    else if (isTerm(k)) buildTermPane(k);
    else buildPane(k);
    const st = PD.get(k);
    if (st) paneWatch.observe(st.root);
    fresh.push(k);
  }

  /* WHO ACTUALLY MOVES, decided before a single node is touched — once the
     first column has been reconciled a travelling pane is already parentless
     and can no longer say where it came from. Carry the INTENT, not the number:
     a pane that was following the live end must still be following it
     afterwards, even though the transcript grew while it was out. */
  const moved: [string, { top: number; end: boolean } | null][] = [];
  for (const col of LAYOUT.cols) {
    const colEl = colFor(col);
    for (const p of col.panes) {
      const st = PD.get(p.key);
      if (!st?.root.parentElement || st.root.parentElement === colEl) continue;
      moved.push([p.key, st.body ? { top: st.body.scrollTop, end: atBottom(st.body) } : null]);
    }
  }

  const top: Element[] = [];
  LAYOUT.cols.forEach((col, ci) => {
    if (ci > 0) top.push(splitFor('h', ci));
    const colEl = colFor(col);
    applyColWidth(colEl, col);
    const inner: Element[] = [];
    col.panes.forEach((p, pi) => {
      const st = PD.get(p.key);
      if (!st) return;
      if (pi > 0) inner.push(splitFor('v', ci, pi));
      st.root.style.flexGrow = String(p.h || 1);
      inner.push(st.root);
    });
    reconcile(colEl, inner);
    top.push(colEl);
  });
  /* A handle on the RIGHT EDGE of the last column, and a spacer for it to grow
     into. Without these the rightmost pane had no edge to pull, so the one
     direction you actually want more room in was the one direction that had no
     grip at all. */
  if (LAYOUT.cols.length) {
    top.push(splitFor('h', LAYOUT.cols.length));
    top.push(COL_SPACER ||= el('div', 'colspacer'));
  }
  reconcile(wrap, top);

  for (const [k, v] of moved) {
    const st = PD.get(k);
    if (st?.body && v) st.body.scrollTop = v.end ? st.body.scrollHeight : v.top;
  }
  /* Only the ones already known to be on the screen. Opening a workspace with
     265 panes used to fetch 115 transcripts in one burst — measured 8 seconds
     of a page that could not be used. The observer's first callback paints the
     handful you can actually see; the rest wait until you scroll to them. */
  for (const k of fresh) if (!isCompose(k) && !isTerm(k) && PD.get(k)?.onScreen === true) updatePane(k);
  // Re-parented, so the xterm needs its size taken again. A pane that stayed
  // put cannot have a different answer — and asking is a forced layout.
  for (const k of fresh) if (isTerm(k)) mountTerm(agentOfTerm(k)!);
  for (const [k] of moved) if (isTerm(k)) mountTerm(agentOfTerm(k)!);
}

/* A column is either AUTO — it takes an equal share of whatever is on screen,
   which is what a freshly opened pane should do — or it is EXPLICIT, because you
   dragged its edge, and then it keeps exactly those pixels and the strip scrolls
   if that no longer fits.

   It used to be ratios only (`flex: 1 1 0` + grow), which meant the columns
   always summed to exactly one screen: dragging could only take width from a
   neighbour, never create any. Old layouts stored pixel numbers as those ratios,
   so they carry over as explicit widths unchanged. */
const colIsAuto = (col: LayoutColumn) => !(Number(col?.w) > 60);
function applyColWidth(elx: HTMLElement, col: LayoutColumn) {
  if (colIsAuto(col)) { elx.style.flex = '1 1 0'; elx.style.width = ''; }
  else { elx.style.flex = '0 0 auto'; elx.style.width = Math.round(col.w) + 'px'; }
}

/* Dividers. Sizes are stored as the pixel widths measured at drop time. */
function makeSplit(axis: 'h' | 'v', ci: number, pi = 0) {
  const s = el('div', axis === 'h' ? 'split-h' : 'split-v');
  s.onpointerdown = (e) => {
    e.preventDefault();
    // Listeners go on the DOCUMENT, not on the divider. Pointer capture was the
    // first attempt and the drag silently did nothing: pointerdown arrived, and
    // everything after it was skipped. A 1px element is also the worst possible
    // thing to rely on for receiving moves. The document always gets them.
    try { s.setPointerCapture(e.pointerId); } catch {}
    const aEl = s.previousElementSibling as HTMLElement | null, bEl = s.nextElementSibling as HTMLElement | null;
    if (!aEl || !bEl) return;
    const horiz = axis === 'h';
    const start = horiz ? e.clientX : e.clientY;
    const aPx = horiz ? aEl.offsetWidth : aEl.offsetHeight;
    const bPx = horiz ? bEl.offsetWidth : bEl.offsetHeight;
    const MIN = horiz ? 320 : 140;
    /* Sideways this resizes the column to the LEFT and nothing else. The one to
       the right is pinned to the width it already had, so it cannot silently
       swallow what you just gained — that pinning is the whole difference
       between "make this wider" and "take it from the neighbour". */
    const bCol = horiz ? LAYOUT.cols[ci] : null;      // absent on the trailing handle
    if (horiz) {
      LAYOUT.cols[ci - 1].w = aPx; applyColWidth(aEl, LAYOUT.cols[ci - 1]);
      if (bCol) { bCol.w = bPx; applyColWidth(bEl, bCol); }
    }
    const onMove = (ev: PointerEvent) => {
      const d = (horiz ? ev.clientX : ev.clientY) - start;
      if (horiz) {
        const a = Math.max(MIN, aPx + d);
        LAYOUT.cols[ci - 1].w = a;
        applyColWidth(aEl, LAYOUT.cols[ci - 1]);
        return;
      }
      const a = Math.max(MIN, aPx + d), b = Math.max(MIN, bPx - d);
      if (a + b > aPx + bPx + 1) return;              // both hit their floor
      aEl.style.flexGrow = String(a); bEl.style.flexGrow = String(b);
      LAYOUT.cols[ci].panes[pi - 1].h = a; LAYOUT.cols[ci].panes[pi].h = b;
    };
    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('dragging');
      saveLayout();
      for (const k of paneKeys()) { try { PD.get(k)?.fit?.fit(); } catch {} }
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    document.body.classList.add('dragging');
  };
  return s;
}

function buildPane(key: string) {
  const root = el('div', 'pane-col'); root.dataset.key = key;
  const head = el('div', 'pane-head');
  const tabs = el('div', 'pane-tabs');
  const body = el('div', 'pane-body');
  const foot = el('div', 'pane-footwrap');
  const draftWrap = el('div', 'pane-draft');
  const draft = el('textarea');
  draft.placeholder = 'Write the next prompt while it works. Saved forever, never sent by this UI.';
  draft.title = '↑ / ↓ walk through your earlier prompts (once the caret cannot move further)  ·  Ctrl+Z or ⌘Z undoes, including a recall or a Clear';
  /* Model and effort, like the extension. The dropdown shows what is REALLY in
     use — read out of the transcript, which is where Claude Code records the
     model and effort of every message — and changing it sends the same
     `/model …` command you would type. So the control cannot claim a setting
     that did not take. */
  const cfgRow = el('div', 'panecfg');
  const mkSel = (kind: 'model' | 'effort', opts: string[]) => {
    const s = el('select', 'cfgsel');
    // An explicit "unknown". Without it an unread value showed the first option
    // — a dropdown reading "low" for an agent running on xhigh states a fact
    // that is not true.
    s.appendChild(Object.assign(el('option'), { value: '', textContent: '—' }));
    s.title = kind === 'model'
      ? 'Model — sends /model. Claude Code also saves this as your default for NEW sessions.'
      : 'Effort — sends /effort. Claude Code also saves this as your default for NEW sessions.';
    for (const o of opts) s.appendChild(Object.assign(el('option'), { value: o, textContent: o }));
    s.onchange = () => { if (s.value) sendSessionCommand(key, `/${kind} ${s.value}`); };
    return s;
  };
  const selModel = mkSel('model', ['opus', 'sonnet', 'haiku', 'fable']);
  const selEffort = mkSel('effort', ['low', 'medium', 'high', 'xhigh', 'max']);
  const rtBadge = el('span', 'cfgruntime');
  rtBadge.hidden = true;
  cfgRow.append(rtBadge, el('span', 'cfglabel', 'model'), selModel, el('span', 'cfglabel', 'effort'), selEffort);

  const bar = el('div', 'draftbar');
  const clip = el('button', 'btn ghost small', '📎');
  clip.title = 'Attach a file — it is saved locally and referenced in the prompt';
  const picker = el('input'); picker.type = 'file'; picker.multiple = true; picker.hidden = true;
  const hint = el('span', 'hint');
  const insert = el('button', 'btn ghost small', 'Insert ⇧⌘↵');
  insert.title = 'Types it into the real terminal without pressing Enter';
  const send = el('button', 'btn primary small', 'Send ⌘↵');
  send.title = 'Attaches if needed, waits for the prompt, pastes and presses Enter — one click';
  const clear = el('button', 'btn ghost small', 'Clear');
  bar.append(clip, picker, hint, el('div', 'spacer'), clear, insert, send);
  draftWrap.append(cfgRow, draft, bar);

  const termWrap = el('div', 'pane-term'); termWrap.hidden = true;
  const termBar = el('div', 'termbar');
  const termTitle = el('span', 'termtitle');
  const termOut = el('button', 'btn ghost small', '⇱ Own pane');
  termOut.title = 'Move the terminal into its own pane, next to the conversation';
  const termApp = el('button', 'btn ghost small', 'Terminal.app');
  termApp.title = 'Open a real Terminal.app window; it returns you to the browser and closes itself';
  const termClose = el('button', 'btn ghost small', 'Close ✕');
  termBar.append(termTitle, el('div', 'spacer'), termOut, termApp, termClose);
  const termHost = el('div', 'termhost');
  termHost.dataset.termkey = key;
  termWatch.observe(termHost);
  termWrap.append(termBar, termHost);

  root.append(head, tabs, body, foot, termWrap, draftWrap);

  tightWatch.observe(root);
  const st: PaneState = { root, head, tabs, body, foot, draft, hint, termWrap, termTitle, termHost,
    selModel, selEffort, rtBadge, navIdx: null, navTop: null,
    history: [], histIdx: null, histStash: null, replacing: false,
    tab: 'chat', tailSession: null, tailOffset: 0, seen: new Set(), term: null, ws: null, loading: false };
  PD.set(key, st);

  // Touching a pane is what counts as reading it — not merely having it open,
  // and it is also how the sidebar learns where your cursor is.
  const focusHere = () => setFocus(key);
  root.addEventListener('pointerdown', () => {
    focusHere();
    if (findAgent(key)?.unread) markRead(key);   // markRead patches its own row
    maybePrewarm(key);
  }, true);
  root.addEventListener('focusin', focusHere);

  const tabList: [PaneTab, string][] = [['chat', 'Conversation'], ['timeline', 'Timeline'], ['intent', 'Brief']];
  for (const [id, label] of tabList) {
    const b = el('button', 'tab' + (id === 'chat' ? ' active' : ''), label);
    b.onclick = () => { st.tab = id; paintTabs(key); loadTab(key); };
    tabs.appendChild(b);
  }
  // Tool traffic is context; the answers are why you opened this. One switch
  // hides everything that carries no words, applied by CSS so it is instant.
  tabs.appendChild(el('div', 'spacer'));

  const nav = el('div', 'promptnav');
  const navUp = el('button', 'pn-btn', '↑');
  navUp.title = 'Your previous prompt  (⌥↑ outside the draft box)';
  const navPos = el('span', 'pn-pos', '–');
  const navDown = el('button', 'pn-btn', '↓');
  navDown.title = 'Your next prompt — past the last one, the live end  (⌥↓ outside the draft box)';
  navUp.onclick = () => jumpPrompt(key, -1);
  navDown.onclick = () => jumpPrompt(key, +1);
  nav.append(el('span', 'pn-label', 'my prompts'), navUp, navPos, navDown);
  tabs.appendChild(nav);

  // Two labels, one button: the long one is the honest name, the short one is
  // what survives a narrow pane. CSS picks; the button never changes meaning.
  const only = el('button', 'tab tabtoggle');
  only.append(el('span', 'lbl-long', 'Answers only'), el('span', 'lbl-short', 'Answers'));
  only.title = 'Hide everything that carries no words';
  only.onclick = () => { PREFS.answersOnly = !PREFS.answersOnly; savePrefs(); applyAnswersOnly(); };
  tabs.appendChild(only);

  // Scrolling back down to the bottom YOURSELF means the same thing as pressing
  // ↓ past the last prompt: you are at the live end again.
  //
  // "Yourself" is the whole difficulty. The jump writes scrollTop too, and when
  // the last prompt happens to sit near the end — measured: 0 px from it — the
  // landing looked exactly like you had scrolled down, so the position flipped
  // straight back to "at end" and ↑ could never walk past the last prompt. The
  // scroll event cannot say who caused it, so remember WHERE we put you: the
  // event that lands on our own pixel is ours, anything else is yours.
  body.addEventListener('scroll', () => {
    if (st.navIdx == null) return;
    if (st.navTop != null && Math.abs(body.scrollTop - st.navTop) < 2) return;
    if (atBottom(body)) { st.navIdx = null; paintNav(key); }
  }, { passive: true });

  st.navPos = navPos; st.navUp = navUp; st.navDown = navDown;
  st.insertBtn = insert; st.sendBtn = send;
  draft.value = drafts.get(key)?.text ?? '';
  draft.addEventListener('input', () => {
    setDraft(key, draft.value); autoGrow(draft);
    // Typing a reply is reading, as much as clicking into the pane is.
    if (findAgent(key)?.unread) markRead(key);
    /* ONE ROW, not 430. The only thing a keystroke changes in the sidebar is
       this agent's draft mark, and a full pass per character was 13ms of script
       plus a style recalculation over every row — on the thread that is
       supposed to be showing the character you just typed. */
    patchRow(key);
    disarm(key);   // the terminal still holds the old text; Send would fire that
    /* WARM THE TERMINAL WHILE YOU TYPE. The attach costs the same seconds
       whether it starts now or on the click — starting it on the first
       keystroke means it is usually up by the time you press Send. Only on a
       live agent (attaching wakes a stopped one, ~0.46 GB, and a typed note is
       not yet a decision to send), only once per pane, never stealing focus. */
    if (!st.prewarmed && draft.value.trim() && findAgent(key)?.alive && st.ws?.readyState !== 1) {
      st.prewarmed = true;
      ensureTerm(key, { focus: false }).catch(() => {});
    }
    // Editing a recalled line stops the browsing, exactly like a shell. Our own
    // replacements also fire `input`, hence the flag.
    if (!st.replacing && st.histIdx != null) { st.histIdx = null; st.histStash = null; paintHistHint(key); }
  });
  draft.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;                       // a held key is one press, not a burst of sends
      if (e.shiftKey) insertDraft(key); else sendNow(key);
      return;
    }
    // ⌘Z is native on macOS; Ctrl+Z is not bound there at all, and it is what
    // was asked for. Both end up in the same browser undo stack.
    if (e.ctrlKey && !e.metaKey && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      try { document.execCommand(e.shiftKey ? 'redo' : 'undo'); } catch {}
      setDraft(key, draft.value); autoGrow(draft); patchRow(key);
      return;
    }
    if (e.ctrlKey && !e.metaKey && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      try { document.execCommand('redo'); } catch {}
      setDraft(key, draft.value); autoGrow(draft); patchRow(key);
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (draft.selectionStart !== draft.selectionEnd) return;   // a selection is an edit, not navigation
    const dir = e.key === 'ArrowUp' ? -1 : 1;
    requestAnimationFrame(() => {
      // Let the browser move the caret first, then look at where it LANDED:
      // at the very start (↑) or the very end (↓) means there was nowhere left
      // to go, and the press was a request for history.
      //
      // "did the caret move?" was the first rule and it was one notch too
      // strict: after a recall the caret sits at the end of a one-line entry,
      // ↑ moves it to 0 — a real move — so walking further back needed two
      // presses. Landing on the edge covers both cases and stays wrap-safe,
      // because the browser, not us, decides what a line is.
      const at = draft.selectionStart;
      if (at !== draft.selectionEnd) return;
      if (dir < 0 ? at !== 0 : at !== draft.value.length) return;
      recallHistory(key, dir);
    });
  });
  insert.onclick = () => insertDraft(key);
  send.onclick = () => sendNow(key);
  clear.onclick = () => { setDraftText(key, ''); st.histIdx = null; st.histStash = null; paintHistHint(key); };

  // Attach: drag onto the box, paste, or the paperclip — all three land in the
  // same place, as a path in the text. The text stays the single truth, so an
  // attachment is saved, restored and sent exactly like the words around it.
  clip.onclick = () => picker.click();
  picker.onchange = () => { attachFiles(key, [...(picker.files ?? [])]); picker.value = ''; };
  draft.addEventListener('dragover', (e) => { e.preventDefault(); draftWrap.classList.add('dropping'); });
  draft.addEventListener('dragleave', () => draftWrap.classList.remove('dropping'));
  draft.addEventListener('drop', (e) => {
    draftWrap.classList.remove('dropping');
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) { e.preventDefault(); attachFiles(key, files); }
  });
  draft.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); attachFiles(key, files); }
  });
  termOut.onclick = () => undockTerm(key);
  termClose.onclick = () => closeTerm(key);
  termApp.onclick = async () => {
    const a = findAgent(key); if (!a?.id) return;
    const r: CommandResult = await (await fetch('/api/open-terminal', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: a.id, backTo: navigator.userAgent.includes('Chrome') ? 'Google Chrome' : 'Safari' }),
    })).json();
    logCmd(r);
  };
  body.addEventListener('scroll', () => { if (atBottom(body)) st.jumpEl && (st.jumpEl.hidden = true); });
  requestAnimationFrame(() => autoGrow(draft));
  return root;
}

function paintTabs(key: string) {
  const st = PD.get(key); if (!st) return;
  [...(st.tabs?.children ?? [])].forEach((b, i) => b.classList.toggle('active', ['chat', 'timeline', 'intent'][i] === st.tab));
}

/* The pane carries BOTH signals at once: its chrome is the agent's colour, and
   its background lightness is the state — grey while it runs, black when it
   rests, amber when it wants you. That is the from-two-metres read. */
export function updatePane(key: string) {
  const st = PD.get(key); if (!st) return;
  const a = findAgent(key);
  // The head is now signature-guarded, so a head written by this branch has to
  // drop the signature with it — otherwise the agent comes back and its head
  // still reads "Session gone".
  if (!a) { st.headSig = null; if (!st.head) return; st.head.textContent = ''; st.head.appendChild(el('div', 'ph-title', 'Session gone')); return; }
  const l = lane(a);
  st.root.style.setProperty('--c', colorOf(a));
  st.root.classList.add(patClass(a));
  /* The pinned pane is LIGHTER, not black — from two metres that is "this is
     the one I am keeping", and it is a different channel from the lane, which
     still owns the colour and the wave. */
  st.root.classList.toggle('pinned', Boolean(a.pinned));
  // Set the lane, keep everything else. Assigning className outright wiped the
  // size classes (`tight`, `narrow`, `vnarrow`) on every refresh; the observer
  // only re-adds them when the pane actually RESIZES, so once a pane sat at its
  // minimum width they were gone for good — which is how the jumper's ↓ ended
  // up clipped in exactly the panes the narrow rules were written for.
  for (const x of LANES) st.root.classList.toggle(x, x === l);

  /* THE HEAD IS REBUILT ONLY WHEN IT SAYS SOMETHING ELSE.

     This function runs for every open pane on every agents payload — 1.5
     seconds apart — and it threw away the whole head and built thirty nodes and
     seven buttons again, whatever had happened. Measured with five panes open:
     25ms each, 121ms per payload, all of it recreating identical markup.

     The signature carries everything the head DRAWS, including where the pane
     sits (the ◀ ▶ ▲ ▼ buttons are enabled by position). Miss a field and the
     head goes stale, which is worse than slow — so the clock is deliberately
     NOT in here: the ticking parts write into the nodes they own
     (`data-live`, `data-ago`), the same mechanism the sidebar rows use. */
  const at = locate(key);
  const headSig = [
    l, a.name, a.alive ? 1 : 0, a.pinned ? 1 : 0, a.id, a.cwd, a.shells, a.waitingFor,
    a.runtime, at ? at.ci : -1, at ? at.pi : -1, at ? LAYOUT.cols[at.ci].panes.length : 0,
    LAYOUT.cols.length, PREFS.archiveStops ? 1 : 0,
  ].join('\u0001');
  if (st.headSig !== headSig) { st.headSig = headSig; paintPaneHead(key, a, l, at); }

  if (st.rtBadge) {
    const rt = a.runtime && a.runtime !== 'claude' ? a.runtime : '';
    st.rtBadge.hidden = !rt;
    st.rtBadge.textContent = rt ? runtimeById(rt).label : '';
    st.rtBadge.title = rt ? (runtimeById(rt).note || (runtimeById(rt).anthropicApi
      ? `Runs on ${runtimeById(rt).label} (Anthropic API).`
      : `Runs on ${runtimeById(rt).label}, not on the Anthropic API.`)) : '';
  }

  const alias = (m: string | null | undefined) => !m ? '' : /opus/.test(m) ? 'opus' : /sonnet/.test(m) ? 'sonnet' : /haiku/.test(m) ? 'haiku' : /fable/.test(m) ? 'fable' : m;
  if (st.selModel && document.activeElement !== st.selModel) {
    const v = alias(a.model);
    if (v && ![...st.selModel.options].some((o) => o.value === v)) st.selModel.appendChild(Object.assign(el('option'), { value: v, textContent: v }));
    if (st.selModel.value !== v) st.selModel.value = v;
  }
  if (st.selEffort && document.activeElement !== st.selEffort && st.selEffort.value !== (a.effort || '')) st.selEffort.value = a.effort || '';

  if (st.tab === 'chat' && st.tailSession !== a.sessionId) loadTab(key);
  else if (st.tab === 'chat') { tailPane(key); paintFoot(key); }
}

/* The head itself — the expensive half, run only when the signature above
   moves. Every button closes over the record it was drawn from, which is why
   every field a button reads is in that signature. */
function paintPaneHead(key: string, a: Agent, l: Lane, at: { ci: number; pi: number } | null) {
  const st = PD.get(key); if (!st?.head) return;

  // NOTE: an open pane deliberately does NOT clear unread any more. It used to,
  // on the theory that "open means looked at" — but with several panes open you
  // are looking at one of them, and every agent that finished in the others had
  // its unread wiped on the next refresh. Reading is now an act: clicking into
  // the pane (below) or the ○ button.
  st.head.textContent = '';
  const line1 = el('div', 'ph-line');
  line1.appendChild(el('span', `dot ${l}` + (a.alive ? '' : ' hollow')));
  const titleEl = el('div', 'ph-title', a.name || a.id || 'Session');
  titleEl.title = a.name || a.id || '';   // the rest of a prompt-as-name, on hover
  line1.appendChild(titleEl);
  // The seven buttons live in ONE box. Without it the row wrapped through the
  // MIDDLE of the group — ◀ ▶ ▲ next to the title, ▼ ● ⌫ ✕ on the line below.
  // As a single item they either all fit beside the name or all move under it.
  const icons = el('div', 'ph-icons');
  const mv = (glyph: string, title: string, dir: 'left' | 'right' | 'up' | 'down', enabled: boolean) => {
    const b = el('button', 'ph-ico', glyph); b.title = title;
    b.disabled = !enabled;
    b.onclick = () => movePane(key, dir);
    icons.appendChild(b);
  };
  if (at) {
    const col = LAYOUT.cols[at.ci];
    mv('◀', 'Move to the column on the left', 'left', true);
    mv('▶', 'Move to the column on the right', 'right', true);
    mv('▲', 'Move up in this column', 'up', at.pi > 0);
    mv('▼', 'Move down in this column', 'down', at.pi < col.panes.length - 1);
  }
  /* The pin sits with the buttons that decide WHERE this chat is, not with the
     ones that end it: it pins the row to the top of the list on the left and
     lifts this pane out of the black. */
  const pin = el('button', 'ph-ico' + (a.pinned ? ' on' : ''));
  pin.appendChild(pinIcon(a.pinned));
  pin.title = a.pinned
    ? 'Unpin — it goes back to its place in the sort'
    : 'Pin to the top — it stays in sight while you work somewhere else';
  pin.onclick = () => setPinned(key, !a.pinned);
  icons.appendChild(pin);
  // A filled envelope, because that is the state this button LEAVES behind.
  const unr = el('button', 'ph-ico'); unr.appendChild(mailIcon(true));
  unr.title = 'Mark unread and close';
  unr.onclick = () => { markUnread(key); closePane(key); };
  icons.appendChild(unr);
  const arc = el('button', 'ph-ico', '⌫');
  arc.title = PREFS.archiveStops && a.alive && TERMINAL.has(l)
    ? 'Archive — hides it and runs `claude stop` to free ~0.46 GB. The conversation is kept.'
    : 'Archive — hides it here. The conversation is kept.';
  arc.onclick = () => setArchived(key, true);
  icons.appendChild(arc);
  const close = el('button', 'ph-close', '✕'); close.title = 'Close pane';
  close.onclick = () => closePane(key);
  icons.appendChild(close);
  line1.appendChild(icons);
  st.head.appendChild(line1);

  const line2 = el('div', 'ph-line2');
  const chip = el('span', 'state-chip ' + l);
  if (l === 'working') {
    chip.appendChild(dotsEl());
    const t = el('span', null, activityText(a)); t.dataset.live = key; t.title = TIMER_TITLE;
    chip.appendChild(t);
  } else chip.textContent = LANE_LABEL[l];
  line2.appendChild(chip);
  if (l !== 'working' && shellNote(a)) {
    const sh = el('span', 'badge-shell', shellNote(a));
    sh.title = 'Its turn is over. Background shells are still running, which is why the daemon calls the process busy.';
    line2.appendChild(sh);
  }
  line2.appendChild(el('span', 'ph-sub', `${a.id ? a.id + ' · ' : ''}${short(a.cwd) || ''}`));
  st.head.appendChild(line2);

  const acts = el('div', 'ph-acts');
  if (a.id) {
    const reply = el('button', 'btn primary small', a.alive ? 'Reply ⏎' : 'Open & reply');
    reply.onclick = () => openTerm(key);
    acts.appendChild(reply);
    const mk = (label: string, cls: string, fn: () => void) => { const b = el('button', 'btn small ' + cls, label); b.onclick = fn; acts.appendChild(b); };
    if (a.alive) mk('Stop', 'ghost danger', () => act('stop', a.id));
    mk('Respawn', 'ghost', () => act('respawn', a.id));
    mk('Delete', 'ghost danger', () => { if (confirm(`claude rm ${a.id}\n\nDeletes the session and its worktree. Sure?`)) act('rm', a.id); });
  }
  st.head.appendChild(acts);
}
