import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { findAgent } from './format.ts';
import { colorOf } from './identity.ts';
import { patchRow } from './list.ts';
import { termHostOf, mountTerm, termKey } from './term-pane.ts';
import { pushHistory, setDraft, autoGrow } from './drafts.ts';
import { logCmd } from './actions.ts';
import { PD } from './state.ts';
import type { PaneState } from './types.ts';

/* --------------------------------------------------------------- terminal */
export function openTerm(key: string, { focus = true }: { focus?: boolean } = {}) {
  const st = PD.get(key), a = findAgent(key);
  if (!st?.termTitle || !a?.id) return;
  if (st.ws?.readyState === 1) { if (focus) st.term?.focus(); return; }
  /* ONE attach per pane. Insert used to call this on every click while the
     socket was still connecting, and each call built another xterm and another
     `claude attach` — that is where the same message landed two, three, four
     times. Connecting, or the rAF below still pending, means: already on it. */
  if (st.ws?.readyState === 0 || st.opening) { st.wantFocus ||= focus; return; }
  const host = termHostOf(key);
  if (!host) return;
  if (st.term) { try { st.term.dispose(); } catch {} st.term = null; st.ws = null; }   // dead socket: rebuild
  st.opening = true; st.wantFocus = focus; st.termUp = false; st.wsOpenAt = 0;
  st.termTitle.textContent = `claude attach ${a.id}`;
  st.term = new Terminal({
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: 12, lineHeight: 1.15, cursorBlink: true, scrollback: 4000,
    theme: { background: '#050505', foreground: '#dcdcdc', cursor: colorOf(a), selectionBackground: '#333' },
  });
  st.fit = new FitAddon();
  st.term.loadAddon(st.fit); st.term.open(host);
  mountTerm(key);                       // shows the bottom strip only if docked
  requestAnimationFrame(() => {
    try { st.fit?.fit(); } catch {}
    if (!st.term) return;
    const { cols, rows } = st.term;
    st.ws = new WebSocket(`ws://${location.host}/pty?id=${encodeURIComponent(a.id ?? '')}&cols=${cols}&rows=${rows}`);
    st.opening = false;
    st.ws.binaryType = 'arraybuffer';
    st.ws.onopen = () => { st.wsOpenAt = Date.now(); };
    st.ws.onmessage = (ev) => {
      const s = typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data);
      if (s.startsWith('{') && /"t":"(started|exit|fatal)"/.test(s)) {
        try {
          const j: { t: string; msg?: string } = JSON.parse(s);
          if (j.t === 'exit') st.term?.write('\r\n\x1b[2m— detached. The session keeps running. —\x1b[0m\r\n');
          if (j.t === 'fatal') st.term?.write('\r\n\x1b[31m' + j.msg + '\x1b[0m\r\n');
          if (j.t === 'started' && st.wantFocus) setTimeout(() => st.term?.focus(), 60);
          return;
        } catch {}
      }
      /* READY = the prompt is drawn. Measured 2026-09-02 on a live agent: the
         socket opens in ~0.1 s, `claude attach` prints "Attaching…" (with
         bracketed-paste ON — so \x1b[?2004h is NOT the signal, it comes 3 s too
         early), and the real screen with its `❯` input box lands at 4.3–5.7 s.
         The old fixed 1.2 s wait pasted into "Attaching…", where the text was
         typed into nothing and silently lost — the "sent once, never arrived"
         case. The `❯` is drawn in every state (idle, working, a dialog's
         cursor), so it is the one thing that means "someone is listening". */
      if (!st.termUp && s.includes('❯')) st.termUp = true;
      st.term?.write(s);
    };
    st.term.onData((d) => { if (st.ws?.readyState === 1) st.ws.send(d); });
    st.term.onResize(({ cols, rows }) => { if (st.ws?.readyState === 1) st.ws.send('\x00resize:' + cols + ',' + rows); });
  });
}
export function closeTerm(key: string) {
  const st = PD.get(key); if (!st) return;
  // Emptying the host is what makes it GONE; tearing down 4000 lines of
  // scrollback is what makes it slow, and nobody is waiting for that.
  const ws = st.ws, term = st.term;
  st.ws = null; st.term = null;
  setTimeout(() => { try { ws?.close(); } catch {} try { term?.dispose(); } catch {} }, 0);
  if (st.termHost) st.termHost.textContent = '';
  const outHost = PD.get(termKey(key));
  if (outHost?.host && outHost.empty) { outHost.host.textContent = ''; outHost.empty.hidden = false; }
  if (st.termWrap) st.termWrap.hidden = true;
  st.opening = false; st.termUp = false;
  disarm(key);   // there is no terminal left to press Enter in
}

/* THE ONE WAIT. Resolves true once the terminal is attached AND Claude Code's
   prompt is drawn (`❯` seen — see onmessage), false if the socket died. Every
   sender goes through here, and concurrent callers share the same promise —
   so the second click during the wait cannot start a second attach or a
   second paste. The fixed 1200 ms sleep that used to sit here was both too
   long on a warm attach and too short on a cold one. */
export function ensureTerm(key: string, { focus = true }: { focus?: boolean } = {}): Promise<boolean> {
  const st = PD.get(key); if (!st || !findAgent(key)?.id) return Promise.resolve(false);
  if (st.ws?.readyState === 1 && st.termUp) return Promise.resolve(true);
  if (st.termWait) return st.termWait;
  openTerm(key, { focus });
  st.termWait = new Promise<boolean>((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      const open = st.ws?.readyState === 1;
      if (open && st.termUp) return resolve(true);
      // No `❯` seen (a split multi-byte chunk, a different CLI): measured to the
      // prompt was 4.3–8.7 s (`claude attach` itself is that slow under load),
      // so the blind fallback sits well past it — pasting early loses the text.
      if (open && Date.now() - (st.wsOpenAt || t0) > 15000) return resolve(true);
      if (st.ws && st.ws.readyState > 1) return resolve(false);                      // closed under us
      if (Date.now() - t0 > 25000) return resolve(open);
      setTimeout(tick, 40);
    };
    tick();
  }).finally(() => { st.termWait = null; });
  return st.termWait;
}

/* Two deliberate steps, both reachable with the mouse alone:
   Insert types the draft into the real terminal, then the same button becomes
   Send and presses Enter. It is still you confirming — you can see exactly
   where the text landed before the second click — but you never have to reach
   for the keyboard. Any edit disarms it, because the terminal would otherwise
   still hold the OLD text while the box shows the new one. */
/* A slash command IS the confirmation — you picked the value from a list, so
   there is nothing further to confirm. It goes through the same real terminal
   as everything else and is written to the command log, and the dropdown then
   re-reads the truth from the transcript. */
export async function sendSessionCommand(key: string, cmd: string) {
  const st = PD.get(key), a = findAgent(key);
  if (!st?.hint || !a?.id) return;
  if (!(await ensureTerm(key))) { st.hint.textContent = 'No terminal — could not send.'; return; }
  st.ws?.send('\x1b[200~' + cmd + '\x1b[201~');
  st.ws?.send('\r');
  logCmd({ ok: true, cmd: `${cmd}   → ${a.id}`, stdout: '', stderr: '' });
  st.hint.textContent = `Sent ${cmd}`;
  setTimeout(() => { if (st.hint?.textContent?.startsWith('Sent /')) st.hint.textContent = ''; }, 5000);
}

function paintDraftBtn(key: string) {
  const st = PD.get(key); if (!st?.insertBtn) return;
  const busy = !!st.sending;
  st.insertBtn.textContent = busy ? 'Opening…' : st.armed ? 'Send ↵' : 'Insert ⇧⌘↵';
  st.insertBtn.classList.toggle('armed', !!st.armed && !busy);
  st.insertBtn.disabled = busy;
  st.insertBtn.title = st.armed
    ? 'Presses Enter in the terminal — glance at it first to see the text landed where you expect'
    : 'Types it into the real terminal without pressing Enter';
  if (st.sendBtn) {
    st.sendBtn.textContent = busy ? 'Opening…' : 'Send ⌘↵';
    st.sendBtn.disabled = busy;
  }
}
export function disarm(key: string) { const st = PD.get(key); if (st?.armed) { st.armed = false; paintDraftBtn(key); } }

/* ONE SEND AT A TIME, per pane. The attach takes a second or three, and the
   buttons kept accepting clicks for that whole time — each one another paste.
   Measured cost: the same prompt at an agent two, three, four times, each a
   full turn of tokens. While a send is in flight both buttons are disabled and
   say so; a click that still gets through (⌘↵ auto-repeat, a queued event) is
   dropped here, not queued. */
async function withSend(key: string, fn: (st: PaneState) => Promise<void>) {
  const st = PD.get(key); if (!st || st.sending) return;
  st.sending = true; paintDraftBtn(key);
  try { await fn(st); } finally { st.sending = false; paintDraftBtn(key); }
}

/* CR is Enter and would SUBMIT at every line break — a three-line draft used
   to fire off its first two lines as separate prompts. LF is what Claude
   Code's own Ctrl+J inserts: a newline inside the prompt.

   Wrapped as a BRACKETED PASTE (measured: Claude Code turns it on with
   \x1b[?2004h). A paste is handled as one block instead of as typing, so an
   "@" in a file reference cannot pop the file picker and swallow the rest. */
function pasteInto(st: PaneState, text: string) {
  st.ws?.send('\x1b[200~' + text.replace(/\r\n?/g, '\n') + '\x1b[201~');
}

/* Insert: type it in, do not press Enter. You look, then Send. */
export function insertDraft(key: string) {
  return withSend(key, async (st) => {
    if (st.armed) return sendDraft(key);
    if (!st.draft || !st.hint) return;
    const text = st.draft.value;
    if (!text.trim()) return;
    if (!(await ensureTerm(key))) { st.hint.textContent = 'No terminal — could not insert.'; return; }
    pasteInto(st, text);
    st.term?.focus();
    st.armed = true;
    st.hint.textContent = 'In the terminal. Click Send, or press Enter there.';
  });
}

/* Send now: attach if needed, wait for the prompt, paste, Enter — one click.
   The waiting has not gone away; it has moved to AFTER the click, where it
   cannot collect more clicks. */
export function sendNow(key: string) {
  return withSend(key, async (st) => {
    if (st.armed) return sendDraft(key);            // the text is already in the terminal
    if (!st.draft || !st.hint) return;
    const text = st.draft.value;
    if (!text.trim()) return;
    st.hint.textContent = 'Opening the terminal…';
    if (!(await ensureTerm(key))) { st.hint.textContent = 'No terminal — not sent. Your text is still here.'; return; }
    // The draft could have been edited while we waited; send what is there NOW.
    const now = st.draft.value;
    if (!now.trim()) return;
    pasteInto(st, now);
    // Let the paste land as one block before Enter follows it on the same pipe.
    await new Promise((r) => setTimeout(r, 200));
    if (st.ws?.readyState !== 1) { st.hint.textContent = 'Terminal closed — not sent. Your text is still here.'; return; }
    finishSend(key);
  });
}

/* Enter, then the bookkeeping that every successful send shares. */
function finishSend(key: string) {
  const st = PD.get(key); if (!st?.draft || !st.hint) return;
  st.ws?.send('\r');
  st.term?.focus();
  // Clearing is safe: if that Enter hit a dialog instead, the text is still
  // sitting visible in the terminal input and nothing is lost.
  pushHistory(st, st.draft.value);
  st.draft.value = ''; setDraft(key, ''); autoGrow(st.draft);
  st.histIdx = null; st.histStash = null;
  st.armed = false; paintDraftBtn(key);
  st.hint.textContent = 'Sent.';
  patchRow(key);
  setTimeout(() => { if (st.hint?.textContent === 'Sent.') st.hint.textContent = ''; }, 4000);
}

function sendDraft(key: string) {
  const st = PD.get(key); if (!st) return;
  if (st.ws?.readyState !== 1) { disarm(key); return; }
  finishSend(key);
}
