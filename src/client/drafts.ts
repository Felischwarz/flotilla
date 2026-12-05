import type { Block, PaneState, TranscriptEvent } from './types.ts';
import { $ } from './dom.ts';
import { WS } from './workspace.ts';
import { patchRow } from './list.ts';
import { paneKeys } from './layout.ts';
import { isTerm } from './term-pane.ts';
import { disarm } from './terminal.ts';
import { PD } from './state.ts';

/* --------------------------------------------------- draft history & undo */
/* WHY THE VALUE IS NEVER ASSIGNED DIRECTLY.
   Setting `textarea.value = x` wipes the browser's own undo stack — after a
   history recall or a Clear, Ctrl/⌘-Z had nothing left to undo. Replacing the
   text as an EDIT (select all, then insertText) keeps that stack intact, so
   undo composes with normal typing and needs no shadow stack of our own.
   `execCommand` is deprecated and still the only way to do this; the direct
   assignment stays as the fallback. */
export function setDraftText(key: string, text: string, { focus = true }: { focus?: boolean } = {}) {
  const st = PD.get(key); if (!st?.draft) return;
  const ta = st.draft;
  const had = document.activeElement;
  if (focus && had !== ta) ta.focus();
  // The flag has to be up BEFORE the edit: `execCommand` fires `input`
  // synchronously, and the input handler is what ends history browsing. Setting
  // it afterwards meant every recall cancelled its own position — the value
  // changed once and then ↑/↓ did nothing.
  st.replacing = true;
  let ok = false;
  if (document.activeElement === ta) {
    ta.setSelectionRange(0, ta.value.length);
    try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }
  }
  if (!ok) ta.value = text;               // undo is lost, but the text is right
  setDraft(key, ta.value); autoGrow(ta); patchRow(key); disarm(key);
  st.replacing = false;
  if (focus && had !== ta && had instanceof HTMLElement) { /* leave focus in the box on purpose */ }
}

/* The history is what you actually asked this agent — read out of the
   transcript, which already knows which user lines were typed by you (the same
   flag the prompt jumper uses). That means it survives a restart, and it also
   contains prompts you typed straight into the terminal, which a store of
   "things this UI sent" never could. Consecutive duplicates collapse, like a
   shell. */
export function pushHistory(st: PaneState | undefined, text: string) {
  if (!st || !text) return;
  const t = text.trim(); if (!t) return;
  const h = (st.history ||= []);
  if (h[h.length - 1] === t) return;
  h.push(t);
  if (h.length > 200) h.shift();
}
export const promptTextOf = (ev: TranscriptEvent) => ev.blocks.filter((b): b is Extract<Block, { t: 'text' }> => b.t === 'text').map((b) => b.text).join('\n');

export function paintHistHint(key: string) {
  const st = PD.get(key); if (!st?.hint) return;
  const h = st.history || [];
  if (st.histIdx == null) { if (/^history /.test(st.hint.textContent ?? '')) st.hint.textContent = ''; return; }
  st.hint.textContent = `history ${h.length - st.histIdx}/${h.length}`;
}

/* ↑/↓ recall — but ONLY when the caret could not move any further in that
   direction. A terminal prompt is one line, so ↑ is free there; a textarea is
   not, and stealing the cursor key would break every multi-line draft. So the
   browser gets the keystroke first, and one frame later we ask whether the
   caret actually moved: if it did, that press was cursor movement and we do
   nothing. This is wrap-safe by construction — no guessing where a soft-wrapped
   line begins. */
export function recallHistory(key: string, dir: number) {
  const st = PD.get(key); if (!st?.draft) return;
  const h = st.history || [];
  if (!h.length) return;
  if (st.histIdx == null) {
    if (dir > 0) return;                       // nothing newer than what you wrote
    st.histStash = st.draft.value;
    st.histIdx = h.length - 1;
  } else {
    const next = st.histIdx + dir;
    if (next < 0) return;                      // oldest entry: stay there
    if (next >= h.length) {                    // past the newest: your own text back
      st.histIdx = null;
      setDraftText(key, st.histStash || '');
      st.histStash = null;
      paintHistHint(key);
      return;
    }
    st.histIdx = next;
  }
  setDraftText(key, h[st.histIdx]);
  st.draft.setSelectionRange(st.draft.value.length, st.draft.value.length);
  paintHistHint(key);
}

/* ------------------------------------------------------------- draft store */
/* Persisted on the server so they survive a server restart, a reboot and a
   crash — localStorage is only the instant-write mirror. */
interface Draft { text: string; at?: number }
export const drafts = new Map<string, Draft>();
const draftTimers = new Map<string, ReturnType<typeof setTimeout> | undefined>();

let lsT: ReturnType<typeof setTimeout> | undefined;
function flushDrafts() {
  clearTimeout(lsT); lsT = undefined;
  try { localStorage.setItem('fleet.drafts', JSON.stringify([...drafts])); } catch {}
}
/* The debounce must never be the reason a draft is missing. Leaving the page is
   the one moment it cannot wait for, so it is written out right there. */
addEventListener('pagehide', flushDrafts);
/* …and the server copy too. localStorage alone is exactly what "clear the
   cache" throws away, so a draft typed in the last 500 ms before closing the
   tab has to leave with the tab. */
addEventListener('pagehide', () => {
  for (const [key, t] of draftTimers) {
    if (!t) continue;
    clearTimeout(t); draftTimers.set(key, undefined);
    const text = drafts.get(key)?.text || '';
    try { navigator.sendBeacon('/api/drafts', new Blob([JSON.stringify({ key, text })], { type: 'application/json' })); } catch {}
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDrafts(); });
export function setDraft(key: string, text: string) {
  if (text) drafts.set(key, { text, at: Date.now() }); else drafts.delete(key);
  /* The in-memory map is updated at once — everything that reads a draft reads
     that. Only the SERIALISATION is debounced: `JSON.stringify` over every
     draft you own ran on every single keystroke, and the store holds dozens of
     them, some thousands of characters long. The server write below was already
     debounced; this one was not. */
  clearTimeout(lsT);
  lsT = setTimeout(flushDrafts, 400);
  clearTimeout(draftTimers.get(key));
  draftTimers.set(key, setTimeout(() => {
    draftTimers.set(key, undefined);
    fetch('/api/drafts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, text }) }).catch(() => {});
  }, 500));
}
export async function loadDrafts() {
  try {
    const local: [string, Draft | string][] = JSON.parse(localStorage.getItem('fleet.drafts') || '[]');
    for (const [k, v] of local) drafts.set(k, typeof v === 'string' ? { text: v, at: 0 } : v);
  } catch {}
  try {
    const { drafts: server }: { drafts?: Record<string, Draft> } = await (await fetch('/api/drafts')).json();
    // The server file is the durable copy; newer wins so an offline edit is kept.
    // An entry with empty text is a TOMBSTONE — it has to take part in the vote
    // (that is the whole point: a deletion must be able to beat a stale mirror)
    // and is dropped afterwards, so nothing downstream ever sees an empty draft.
    for (const [k, v] of Object.entries(server || {})) {
      const cur = drafts.get(k);
      if (!cur || (v.at || 0) >= (cur.at || 0)) drafts.set(k, v);
    }
    /* A local copy that won the vote is newer than the durable one — a tab
       closed before its write left. Hand it to the server now, or it lives
       only in this browser's cache. */
    for (const [k, v] of drafts) {
      const s = server?.[k];
      if (v?.text && (!s || (v.at || 0) > (s.at || 0))) {
        fetch('/api/drafts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: k, text: v.text }) }).catch(() => {});
      }
    }
    for (const [k, v] of [...drafts]) if (!v?.text) drafts.delete(k);
    try { localStorage.setItem('fleet.drafts', JSON.stringify([...drafts])); } catch {}
  } catch {}
}
/* Export: every input box of THIS workspace — started agents and unstarted
   compose panes alike — as one .txt, entries separated by two blank lines.
   Read-only: it reads the draft map and the layout and changes neither. */
export function exportInputs() {
  const parts = [];
  for (const k of paneKeys()) {
    if (isTerm(k)) continue;
    const t = (drafts.get(k)?.text || '').trim();
    if (t) parts.push(t);
  }
  const btn = $('#btnExport');
  if (!parts.length) { btn.textContent = 'empty'; setTimeout(() => { btn.textContent = '⇩ TXT'; }, 1500); return; }
  const url = URL.createObjectURL(new Blob([parts.join('\n\n') + '\n'], { type: 'text/plain;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `flotilla-inputs-${WS}-${new Date().toISOString().slice(0, 10)}.txt` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  btn.textContent = `${parts.length} ✓`; setTimeout(() => { btn.textContent = '⇩ TXT'; }, 1500);
}
/* The box grows with what you write, but never past a third of its own pane —
   a fixed 240px cap is too tall in a short pane and pushes its own buttons out
   of view. */
export function autoGrow(ta: HTMLTextAreaElement) {
  const pane = ta.closest('.pane-col');
  const tight = pane?.classList.contains('tight');
  const floor = tight ? 36 : 58;
  const room = pane ? Math.max(floor, pane.clientHeight * (tight ? 0.22 : 0.34)) : 240;
  ta.style.height = 'auto';
  ta.style.height = Math.min(240, room, Math.max(floor, ta.scrollHeight)) + 'px';
}
