import type { Agent, CommandResult } from './types.ts';
import { scheduleList } from './schedule.ts';
import { findAgent, keyOf } from './format.ts';
import { lane } from './lanes.ts';
import { updateAmbient } from './sound.ts';
import { PREV_UNREAD } from './transitions.ts';
import { SIG_SELF, patchRow } from './list.ts';
import { locate, closePane } from './layout.ts';
import { updatePane } from './panes.ts';
import { logCmd } from './actions.ts';
import { PREFS } from './state.ts';

/* WHAT YOU JUST CLICKED OUTRANKS WHAT THE SERVER LAST SAID.

   Every action here is optimistic, and the feed is 1.5 seconds wide: the
   payload that answers your click was computed BEFORE it, so applying it
   verbatim un-archives the row you just archived and it flickers back under
   your cursor — with the next click landing on the wrong agent. So a click
   writes an override that survives incoming payloads until the server agrees
   (or until it clearly never will). */
interface Mark { archived?: boolean; unread?: boolean; pinned?: boolean; pinnedAt?: number | null }
const OVERRIDE = new Map<string, Mark & { at: number }>();          // key -> { archived?, unread?, at }
const OVERRIDE_TTL = 20000;
function override(key: string, patch: Mark) {
  const cur = OVERRIDE.get(key) || {};
  OVERRIDE.set(key, { ...cur, ...patch, at: Date.now() });
  const a = findAgent(key);
  if (a) { Object.assign(a, patch); SIG_SELF.delete(a); }   // the record moved under its cached signature
  /* The sound follows the edge into unread (see detectTransitions), and YOUR
     click is not that edge — marking a row unread by hand would otherwise ring
     on the next payload, as if the agent had just finished. */
  if (patch.unread !== undefined) PREV_UNREAD.set(key, Boolean(patch.unread));
}
/* Applied to every payload before anything looks at it. An override retires as
   soon as the server says the same thing — anything else would make a stale
   click permanent. */
export function applyOverrides(list: Agent[]) {
  if (!OVERRIDE.size) return list;
  const now = Date.now();
  for (const a of list) {
    const o = OVERRIDE.get(keyOf(a));
    if (!o) continue;
    let agrees = true;
    for (const f of ['archived', 'unread', 'pinned'] as const) {
      if (o[f] === undefined) continue;
      if (Boolean(a[f]) !== o[f]) { a[f] = o[f]; agrees = false; SIG_SELF.delete(a); }
    }
    if (agrees || now - o.at > OVERRIDE_TTL) OVERRIDE.delete(keyOf(a));
  }
  return list;
}

/* Unread, like mail. The server owns the flag because an agent that finishes
   while this page is closed still has to be unread when you come back. */
export function markRead(key: string) {
  const a = findAgent(key);
  if (!a?.unread) return;
  override(key, { unread: false });                  // optimistic, so the UI never lags a click
  fetch('/api/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, unread: false }) }).catch(() => {});
  patchRow(key);
}
export function markUnread(key: string) {
  override(key, { unread: true });
  fetch('/api/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, unread: true }) }).catch(() => {});
  patchRow(key); updateAmbient();
}
export const TERMINAL = new Set<string>(['done', 'failed', 'stopped', 'idle']);
/* NOT awaited anywhere. Archiving a finished agent also runs `claude stop` on
   the server, which takes seconds — long enough that archiving ten agents in a
   row used to mean ten waits, each one with the list frozen on rows that were
   already gone. The screen is right immediately; the request is a background
   errand that only ever comes back to print the command it ran. */
export function setArchived(key: string, archived: boolean) {
  const a = findAgent(key);
  // Stopping frees the measured ~460 MB, but only a FINISHED agent's process is
  // pure waste. Archiving something mid-run must never kill it.
  const stop = Boolean(archived && PREFS.archiveStops && a?.alive && a?.id && TERMINAL.has(lane(a)));
  override(key, archived ? { archived: true, unread: false } : { archived: false });
  if (archived && locate(key)) closePane(key);       // renders the list itself
  else { scheduleList(); updateAmbient(); }
  fetch('/api/archive', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, archived, stop }),
  }).then((r): Promise<CommandResult | null> => r.json()).then((r) => { if (r?.cmd) logCmd(r); }).catch(() => {});
}

/* PINNED = "I am coming back to this one." It is the one mark that outranks the
   sort: a pinned chat is drawn at the very top and stays there while you work
   somewhere else, so leaving a conversation can no longer lose it.

   It is NOT a second archive. The agent keeps its lane, its unread mark and its
   place in every filter — the pin decides only WHERE the row is drawn. And it
   lives on the server (like unread and archived), because a pin that a reload
   forgets is not a pin. */
export function setPinned(key: string, pinned: boolean) {
  /* `pinnedAt` comes along optimistically because it is the SORT KEY of the top
     group: without it the row you just pinned has no timestamp until the next
     payload, sorts as if it were pinned in 1970, and lands UNDER the pin you
     set a minute ago — for 1.5 seconds, under your cursor. The server's own
     value overwrites it on the next payload; they agree to the millisecond. */
  override(key, { pinned, pinnedAt: pinned ? Date.now() : null });
  fetch('/api/pin', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, pinned }),
  }).catch(() => {});
  /* The pin moves the row to another place in the list, so this is a full pass,
     not a patchRow — and the open pane repaints because its own chrome carries
     the mark too. Both are asked for, not run: the pin has to look pressed in
     THIS frame, and neither of those two answers the click. */
  scheduleList();
  if (locate(key)) updatePane(key);
}
