import { $ } from './dom.ts';
import { WSINFO, wsLabel, WS } from './workspace.ts';
import { lane } from './lanes.ts';
import { paintFavicon, paintPip } from './pip.ts';
import { inFleet } from './list.ts';
import { SOUND, AGENTS } from './state.ts';

export interface WebkitWindow extends Window { webkitAudioContext?: typeof AudioContext }

/* ------------------------------------------------------------------ sound */
/* A SLEEPING AUDIO CONTEXT SWALLOWS SOUNDS WITHOUT AN ERROR.

   A browser hands out a context that is allowed to make noise only after the
   page has been touched, and a dashboard can sit untouched on a second monitor
   for an hour before the first agent finishes. The old line was
   `if (AC.state === 'suspended') AC.resume();` and then it scheduled the notes
   regardless. Two things wrong with that, and neither of them reports itself:

   - `resume()` is a PROMISE, and before a gesture it is REJECTED. The rejection
     was dropped on the floor, the notes went into a context that was still
     asleep, and nothing in the page ever woke it again — the only other caller
     of `resume()` was the next beep, which would be rejected for the same
     reason. Every sound before the first click was lost, silently.
   - Nothing re-armed it later either. A context the tab or the machine puts to
     sleep after a long idle produces the same failure hours into a page that
     had been working, which is exactly what "sometimes it doesn't play" is.

   So: play only on a RUNNING context; if it is asleep, wake it and play when
   it is awake; and if it cannot be woken yet, HOLD the sound and play it on the
   first touch of the page. Measured on a suspended context: the beep is held
   (nothing played), and the first pointerdown plays it. A note is worth
   arriving a moment late. It is not worth losing.

   One thing that turned out NOT to be the mechanism, so nobody re-derives it:
   a suspended context's `currentTime` does not jump forward while it sleeps, so
   scheduling off the frozen clock is not scheduling into the past. Measured
   both ways through an analyser — same peak, 0.139. The bug was the context
   never running, not the time it was given. */
export let AC: AudioContext | null = null;
export function setAc(v: AudioContext | null) { AC = v; return v; }
let PENDING: number[] | null = null;                  // a sound that arrived while the context slept
function audio() {
  const C = window.AudioContext || (window as WebkitWindow).webkitAudioContext;
  if (!C) return null;
  if (!AC) AC = new C();
  return AC;
}
function playNotes(ac: AudioContext, notes: number[]) {
  // A block of margin, not a fix: scheduling on the exact current time races
  // the audio thread's next render quantum for no gain.
  const now = ac.currentTime + 0.02;
  notes.forEach((f, i) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(ac.destination);
    const t = now + i * 0.13;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.start(t); o.stop(t + 0.24);
  });
}
export function beep(kind: 'needs' | 'failed' | 'done') {
  if (!SOUND) return;
  try {
    const ac = audio();
    if (!ac) return;
    const notes = kind === 'needs' ? [660, 880] : kind === 'failed' ? [400, 300] : [880, 1170];
    if (ac.state === 'running') { playNotes(ac, notes); return; }
    PENDING = notes;
    ac.resume().then(() => { const n = PENDING; PENDING = null; if (n && SOUND) playNotes(ac, n); }).catch(() => {});
  } catch {}
}
/* THE HANDSHAKE THAT MAKES SOUND POSSIBLE AT ALL. The browser hands out a
   context that may make noise only after the page has been touched, so the
   context is built and woken on the first pointer or key — before any agent
   needs it — and woken again whenever the tab comes back, which is where a
   sleeping context is otherwise discovered one lost beep too late. Anything
   that was held while it slept plays here. */
function armAudio() {
  try {
    const ac = audio();
    if (!ac || ac.state === 'running') { const n = PENDING; PENDING = null; if (ac && n && SOUND) playNotes(ac, n); return; }
    ac.resume().then(() => { const n = PENDING; PENDING = null; if (n && SOUND) playNotes(ac, n); }).catch(() => {});
  } catch {}
}
addEventListener('pointerdown', armAudio, { capture: true, passive: true });
addEventListener('keydown', armAudio, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) armAudio(); });
let flashT: ReturnType<typeof setTimeout> | undefined;
export function flashFrame(kind: 'needs' | 'failed' | 'done') {
  const f = $('#frame');
  f.className = 'frame ' + kind;
  clearTimeout(flashT);
  if (kind !== 'needs') flashT = setTimeout(() => (f.className = 'frame'), 2600);
}
/* The browser tab has to answer "where are my agents?" while you are looking at
   something else entirely — so both the title AND the favicon carry the state. */
export function updateAmbient() {
  // inFleet, not inScope: the tab describes the live fleet even while you are
  // browsing the archive. This counted every agent before, including the
  // interactive terminal sessions the list hides — the same mismatch as the
  // header pills, one consumer further along.
  const vis = AGENTS.filter(inFleet);
  const needs = vis.filter((a) => lane(a) === 'needs').length;
  const working = vis.filter((a) => lane(a) === 'working').length;
  const unread = vis.filter((a) => a.unread).length;

  const f = $('#frame');
  if (needs) { if (!f.classList.contains('needs')) f.className = 'frame needs'; }
  else if (f.classList.contains('needs')) f.className = 'frame';

  // No separate "done" here: the pill says "12 done" (all of them) while the
  // tab meant "1 done" (only the unread ones) — two different meanings under
  // one word. The unread badge already is the finished-and-unseen signal.
  const bits = [];
  if (needs) bits.push(`${needs} need you`);
  if (working) bits.push(`${working} running`);
  const badge = unread ? `(${unread}) ` : '';
  // the workspace name has to survive here — boot set it once and this
  // overwrote it on the very next tick. It leads, because with one tab per
  // folder the tab strip is where you tell them apart.
  const ws = WSINFO ? `${wsLabel()} · ` : (WS === 'main' ? '' : `[${WS}] `);
  document.title = bits.length ? `${badge}${ws}${bits.join(' · ')} — flotilla` : `${ws}flotilla`;

  paintFavicon(needs ? '#ffffff' : unread ? '#c4c4c4' : working ? '#8a8a8a' : '#3a3a3a', unread);

  /* The floating window reads its numbers from HERE, never from AGENTS itself.
     A second place that counts is a second place that can be wrong, and this
     one is read from another monitor where you cannot cross-check it.
     `done` is deliberately not the pill's "done" (all of them) but the ones
     that finished while you were away and you have not looked at yet — which
     is what unread means on a terminal lane, and what you actually asked for. */
  paintPip({
    needs, working,
    done: vis.filter((a) => a.unread && (lane(a) === 'done' || lane(a) === 'failed')).length,
  });
}
