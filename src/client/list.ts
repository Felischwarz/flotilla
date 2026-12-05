import { $, esc, el, locateIcon, mailIcon, pinIcon } from './dom.ts';
import { inWorkspace, ALL_FOLDERS, ROOT } from './workspace.ts';
import { scheduleList } from './schedule.ts';
import { savePrefs } from './prefs.ts';
import { markRead, markUnread, setPinned, TERMINAL, setArchived } from './marks.ts';
import { keyOf, findAgent, short, dotsEl, ago } from './format.ts';
import { lane, LANE_ORDER, LANE_LABEL, shellNote } from './lanes.ts';
import { colorOf, patternOf, patClass } from './identity.ts';
import { promptStart, activityText, TIMER_TITLE } from './activity.ts';
import { updateAmbient } from './sound.ts';
import { paneKeys, locate, showPane } from './layout.ts';
import { drafts } from './drafts.ts';
import { setAllFolders } from './workspace-dialog.ts';
import { ARCHIVE_VIEW, FOCUSED, PREFS, AGENTS, setArchiveView } from './state.ts';
import type { Agent, Lane } from './types.ts';

/* ------------------------------------------------------------------- list */
/* Order by when YOU last spoke to it, not by its last internal change. Sorting
   on "last change" makes the working list shuffle every few seconds as tool
   calls land — the list moves while you are reading it. Last input only moves
   when you do something, so the order holds still.

   One exception, and it is an EVENT, not a level: finishing, failing or asking
   for you. Those happen once, so they cannot make the list shuffle — and an
   agent that just came back with its result belongs at the top, above the ones
   you prompted after it, or you scroll past it every time. `laneAt` is the
   server's edge clock (when the lane was entered), and only the lanes that want
   you count; a working agent's laneAt is when it started, which is noise. */
export const ATTENTION_LANES = new Set(['done', 'failed', 'needs']);
const isLane = (k: string): k is Lane => k in LANE_LABEL;
const promptTs = promptStart;        // the same clock, and the same cache
const attentionTs = (a: Agent): number => (a.laneAt && ATTENTION_LANES.has(lane(a))) ? a.laneAt : 0;
const ts = (a: Agent): number => Math.max(promptTs(a), attentionTs(a));
const SORTS: Record<string, (a: Agent, b: Agent) => number> = {
  recent:  (a, b) => ts(b) - ts(a),
  oldest:  (a, b) => ts(a) - ts(b),
  unread:  (a, b) => (b.unread ? 1 : 0) - (a.unread ? 1 : 0) || ts(b) - ts(a),
  name:    (a, b) => String(a.name || a.id || '').localeCompare(String(b.name || b.id || '')),
  created: (a, b) => (Date.parse(String(b.createdAt || 0)) || b.startedAt || 0) - (Date.parse(String(a.createdAt || 0)) || a.startedAt || 0),
  folder:  (a, b) => String(a.cwd || '').localeCompare(String(b.cwd || '')) || ts(b) - ts(a),
};

/* ONE definition of "an agent I am currently looking after". The header pills
   and the list both read it, because they disagreed before: the header counted
   interactive terminal sessions that the list hides by default, so it said
   "4 working" over a list showing 3. A count you cannot point at is worse than
   no count. */
const showsTerminals = () => $<HTMLInputElement>('#showInteractive').checked;

/** The live fleet — what the pills and the browser tab describe. */
export function inFleet(a: Agent): boolean {
  if (a.archived) return false;
  if (!inWorkspace(a)) return false;
  if (a.kind === 'interactive' && !showsTerminals()) return false;
  return true;
}

/* WHAT A QUERY SEARCHES.

   The fields were never the problem: `intent` is the FIRST PROMPT, complete —
   measured over 40 agents, not one was truncated (median 1720, longest 9838
   characters, identical to the transcript). What broke finding things was that
   the search only ever saw what the list was already showing. Measured on the
   live fleet: 178 of 268 agents were hidden as done/stopped, 21 archived, 11
   interactive — leaving **58 of 268 (21%)** that any query could reach at all.
   Four out of five agents were unfindable no matter what you typed.

   So a query overrules the browsing filters. Hiding finished agents is for
   BROWSING; typing is asking to FIND, and those are different intentions. The
   archive stays its own room — but the list says how many matches are in there
   and takes you across. */
const hayOf = (() => {
  const memo = new WeakMap<Agent, string>();
  return (a: Agent) => {
    let h = memo.get(a);
    if (h === undefined) {
      h = [a.name, a.detail, a.intent, a.cwd, a.id].filter(Boolean).join(' \n').toLowerCase();
      memo.set(a, h);
    }
    return h;
  };
})();
/* Every word must appear, in any order and anywhere. A single `includes` of the
   whole query meant "login bug" found the agent and "bug login" found nothing. */
const hits = (a: Agent, tokens: string[]) => { const h = hayOf(a); return tokens.every((t) => h.includes(t)); };
let QTOKENS: string[] = [];

/* A window around the first match, so the reason the row is here is on screen.
   Prompts run to thousands of characters; their first 190 almost never contain
   the word you typed. */
function snippetFor(a: Agent, tokens: string[]): string | null {
  for (const field of [a.intent, a.detail, a.cwd]) {
    const src = String(field || '');
    if (!src) continue;
    const low = src.toLowerCase();
    const i = low.indexOf(tokens[0]);
    if (i < 0) continue;
    const from = Math.max(0, i - 55);
    return (from ? '… ' : '') + src.slice(from, from + 190).trim() + (from + 190 < src.length ? ' …' : '');
  }
  return null;
}
function highlight(text: string, tokens: string[]): string {
  let out = esc(text);
  for (const t of tokens) {
    if (!t) continue;
    const re = new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    out = out.replace(re, (m) => `<mark>${m}</mark>`);
  }
  return out;
}

/* A ROW IS ONLY REBUILT WHEN WHAT IT SHOWS CHANGES.

   The list is rebuilt on every agents payload — every 1.5 seconds — and on
   every keystroke in the search box. Measured at this fleet's size: 236 rows,
   about 15 elements each, 74ms per pass, while typically 8 of those rows had
   actually moved. 74ms is four dropped frames, and it lands on the same thread
   that is supposed to be accepting your keystrokes.

   Re-appending an existing node MOVES it, which is cheap; it is the
   construction that costs. So the signature carries everything the row draws —
   miss one and the row goes stale, which is worse than slow. */
/* NOT in the signature: anything that changes on the CLOCK rather than on the
   agent. `ago(ts(a))` did, and below a minute it ticks every second — so every
   recently-touched row was rebuilt once a second, all day. Two things break
   when a row is rebuilt under the pointer: the replacement node does not get
   `:hover` until the mouse moves again (so its buttons vanish and come back
   "after a few seconds"), and a click whose mousedown and mouseup land on two
   different nodes is never delivered at all. The clock now writes into the node
   it owns — `data-ago`, the same mechanism the pane footer uses. */
let PANE_IDX = new Map<string, number>();            // rebuilt once per pass, not once per row
/* THE HALF THAT IS THE AGENT IS CACHED ON THE AGENT.

   A payload replaces only the records that moved, so an unchanged agent is
   literally the same object as last pass and its half of the signature cannot
   have changed. Measured: of the 13ms a list pass costs, 7.7ms was rebuilding
   516 signatures of which a handful differed. The WeakMap dies with the record.

   The one thing that can go wrong is a record mutated IN PLACE — `override`
   does exactly that when you click archive or pin — so both places that write
   into a live record drop its entry (see `override`, `applyOverrides`). */
export const SIG_SELF = new WeakMap<Agent, string>();
const selfSig = (a: Agent, l: Lane) => {
  let sig = SIG_SELF.get(a);
  if (sig === undefined) {
    sig = [
      l, a.name, a.unread ? 1 : 0, a.detail, a.activity?.said, a.cwd, a.waitingFor,
      a.shells, a.archived ? 1 : 0, a.pinned ? 1 : 0, a.alive ? 1 : 0, a.id, colorOf(a), patternOf(a),
      // The ANCHOR, not the text it produces: `ts` moves when the agent gets a
      // prompt or finishes — twice an hour, not once a second — and the row has
      // to be rebuilt then, or its clock keeps counting from the old moment.
      ts(a), String(a.intent || '').length,
    ].join('\u0001');
    SIG_SELF.set(a, sig);
  }
  return sig;
};
/* …and the half that is the SCREEN is not: which pane it is open in, whether it
   holds the cursor, what you have typed into the search box. Those change for
   every row at once, and computing them is six lookups. */
const rowSig = (a: Agent, l: Lane) => {
  const k = keyOf(a);
  return selfSig(a, l) + '\u0001' + [
    PANE_IDX.get(k) ?? -1, FOCUSED === k ? 1 : 0, drafts.has(k) ? 1 : 0,
    QTOKENS.join(' '), ARCHIVE_VIEW ? 1 : 0, PREFS.archiveStops ? 1 : 0,
  ].join('\u0001');
};
interface SeqItem { id: string; sig: string; make: () => HTMLElement; node?: HTMLElement }
/* What is on screen right now, in order. Holds only nodes that ARE in the
   document, so it cannot accumulate detached ones. */
let LIST_SEQ: SeqItem[] = [];
/* A row the pointer is inside, or that holds the keyboard focus, is a row you
   are AIMING AT. It is never swapped out from under you; its repaint waits for
   the pointer to leave. Nothing is lost — the deferred pass runs on mouseleave
   and again on the next payload. */
export let LIST_DEFERRED = false;
/* WHICH ROW THE POINTER IS ON IS REMEMBERED, NOT ASKED. Asking — `matches(':hover')`
   — makes the browser bring style up to date first, and after a row has just
   been removed that means recalculating all 430 of them: measured 54ms per
   archive, on the click path, for a question a pointerover listener answers
   for free. */
export let HOVER_ROW: Element | null = null;
export function setHoverRow(v: Element | null) { HOVER_ROW = v; return v; }
const rowHot = (node: HTMLElement | undefined) => node === HOVER_ROW || Boolean(node?.contains(document.activeElement));
/* Repaint ONE row. An action on a row changes that row, not the other 235 —
   rebuilding the whole list to flip one mail icon is how ten archive clicks in
   a row turn into ten full passes. */
export function patchRow(key: string) {
  const a = findAgent(key);
  // Not an agent at all (a compose pane holds a key no row can carry): there is
  // nothing to patch and nothing to rebuild.
  if (!a) return;
  const i = LIST_SEQ.findIndex((x) => x.id === 'r:' + key);
  if (i < 0) { scheduleList(); return; }
  const l = lane(a), sig = rowSig(a, l);
  if (sig === LIST_SEQ[i].sig) return;
  const node = agentRow(a, l);
  LIST_SEQ[i].node?.replaceWith(node);
  LIST_SEQ[i].sig = sig; LIST_SEQ[i].node = node; LIST_SEQ[i].make = () => agentRow(a, l);
}

export function renderList() {
  const q = $<HTMLInputElement>('#search').value.trim().toLowerCase();
  QTOKENS = q ? q.split(/\s+/).filter(Boolean) : [];
  const showDone = $<HTMLInputElement>('#showDone').checked;
  LIST_DEFERRED = false;
  PANE_IDX = new Map(paneKeys().map((k, i): [string, number] => [k, i]));

  const rows = AGENTS.filter((a) => {
    // the archive is a separate room, in both directions
    if (Boolean(a.archived) !== ARCHIVE_VIEW) return false;
    // and so is every other folder — this window is about ONE
    if (!inWorkspace(a)) return false;
    if (QTOKENS.length) return hits(a, QTOKENS);
    /* A PIN BEATS THE TWO BULK SWITCHES. `done` and `terminals` mean "collapse
       the noise"; the pin means "not this one". A pinned chat that vanishes
       because you folded away finished agents is the exact thing the pin was
       put there to prevent. The search and the archive room still win — one is
       a question you asked, the other is a different room. */
    if (a.pinned) return true;
    if (a.kind === 'interactive' && !showsTerminals()) return false;
    const l = lane(a);
    // the done checkbox only collapses the list; the pill stays the reminder
    // that finished agents exist
    if (!ARCHIVE_VIEW && !showDone && (l === 'done' || l === 'stopped')) return false;
    return true;
  });
  const elsewhere = QTOKENS.length
    ? AGENTS.filter((a) => Boolean(a.archived) !== ARCHIVE_VIEW && inWorkspace(a) && hits(a, QTOKENS)).length : 0;
  // a search must not say "nothing" while the agent sits in another folder either
  const otherFolders = QTOKENS.length && !ALL_FOLDERS
    ? AGENTS.filter((a) => Boolean(a.archived) === ARCHIVE_VIEW && !inWorkspace(a) && hits(a, QTOKENS)).length : 0;

  /* THE PIN OUTRANKS THE SORT — that is the entire point of it. Pinned rows are
     lifted out here and drawn in their own group above everything, newest pin
     first, whatever the sort and the grouping do below. Three rules keep it
     from becoming a second, silent filter:

     · the pin only MOVES a row, it never hides one — switch the top group off
       (the `pins` checkbox) and the same rows sort in with the rest again;
     · the archive stays a separate room in both directions, so the top group
       exists on the dashboard only (archiving takes the pin off anyway);
     · a search still searches everything — a pinned row that does not match
       the query is gone from the list like any other. */
  const pinsTop = PREFS.pinsTop !== false && !ARCHIVE_VIEW;
  const pins = pinsTop ? rows.filter((a) => a.pinned).sort((x, y) => (y.pinnedAt || 0) - (x.pinnedAt || 0)) : [];
  const pinned = new Set(pins.map(keyOf));
  const rest = pins.length ? rows.filter((a) => !pinned.has(keyOf(a))) : rows;

  const within = SORTS[PREFS.sort] || SORTS.recent;
  const list = $('#list');
  /* Read here, where the layout is still clean and it is free — never after
     the DOM has been touched, where the same read makes the browser lay out
     every row before it can answer. It is only WRITTEN back when a row was
     actually taken out, which is the one case the browser cannot hold by
     itself: archiving something above the fold pulls the whole list up under
     your cursor, and the next click lands on the wrong agent. */
  const keep = list.scrollTop;

  const groupsOf = (): [string, Agent[]][] => {
    if (PREFS.group === 'none') return [['', rest.slice().sort(within)]];
    if (PREFS.group === 'folder') {
      const m = new Map<string, Agent[]>();
      for (const a of rest) { const k = short(a.cwd) || '—'; const g = m.get(k); if (g) g.push(a); else m.set(k, [a]); }
      return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([k, v]) => [k, v.sort(within)]);
    }
    const m = new Map<Lane, Agent[]>();
    for (const a of rest) { const k = lane(a); const g = m.get(k); if (g) g.push(a); else m.set(k, [a]); }
    return [...m.entries()].sort((x, y) => LANE_ORDER[x[0]] - LANE_ORDER[y[0]]).map(([k, v]) => [k, v.sort(within)]);
  };

  /* Describe the list first, TOUCH it second. Emptying the sidebar and
     re-appending 236 rows costs a full layout every 1.5 seconds — measured
     114ms, four dropped frames, on the same thread that is meant to accept your
     keystrokes. Almost always the sequence is identical and a handful of
     signatures moved, so only those nodes get replaced and the browser has
     nothing to re-lay-out. */
  const seq: SeqItem[] = [];
  if (pins.length) {
    const unread = pins.filter((a) => a.unread).length;
    seq.push({
      id: 'g:__pins', sig: ['pins', pins.length, unread, pins.map(keyOf).join(',')].join('\u0001'),
      make: () => {
        const h = el('div', 'group pins');
        h.appendChild(el('span', 'gname', 'Pinned'));
        h.appendChild(el('span', 'gcount', String(pins.length)));
        if (unread) h.appendChild(el('span', 'gunread', `${unread} unread`));
        h.title = 'Pinned chats stay on top. The `pins` switch below sorts them back in.';
        return h;
      },
    });
    for (const a of pins) {
      const l = lane(a);
      seq.push({ id: 'r:' + keyOf(a), sig: rowSig(a, l), make: () => agentRow(a, l) });
    }
  }
  for (const [gk, items] of groupsOf()) {
    if (gk !== '') {
      const unread = items.filter((a) => a.unread).length;
      const collapsed = Boolean(PREFS.collapsed[gk]);
      seq.push({
        id: 'g:' + gk, sig: [gk, items.length, unread, collapsed ? 1 : 0, PREFS.group].join('\u0001'),
        make: () => {
          const h = el('div', 'group ' + (PREFS.group === 'state' ? gk : ''));
          h.appendChild(el('span', 'gname', PREFS.group === 'state' ? ((isLane(gk) && LANE_LABEL[gk]) || gk) : gk));
          h.appendChild(el('span', 'gcount', String(items.length)));
          if (unread) h.appendChild(el('span', 'gunread', `${unread} unread`));
          h.onclick = () => { PREFS.collapsed[gk] = !PREFS.collapsed[gk]; savePrefs(); renderList(); };
          if (collapsed) h.classList.add('collapsed');
          return h;
        },
      });
      if (collapsed) continue;
    }
    for (const a of items) {
      const l = lane(a);
      seq.push({ id: 'r:' + keyOf(a), sig: rowSig(a, l), make: () => agentRow(a, l) });
    }
  }
  if (!rows.length) {
    const none = !ARCHIVE_VIEW && !QTOKENS.length && !ALL_FOLDERS && ROOT && !AGENTS.some(inWorkspace);
    const txt = ARCHIVE_VIEW ? 'Nothing archived.'
      : none ? `No agents in ${short(ROOT)} yet. “+ New agent” starts one here.` : 'Nothing matches.';
    seq.push({ id: 'empty', sig: txt, make: () => el('div', 'nores', txt) });
  }
  /* The archive stays a separate room — but a search must never be able to say
     "nothing" while the thing sits one room over. */
  if (elsewhere) {
    const txt = `${elsewhere} more ${ARCHIVE_VIEW ? 'on the dashboard' : 'in the archive'} →`;
    seq.push({ id: 'more', sig: txt, make: () => {
      const more = el('div', 'searchmore', txt);
      more.onclick = () => { setArchiveView(!ARCHIVE_VIEW); renderList(); };
      return more;
    } });
  }
  if (otherFolders) {
    const txt = `${otherFolders} more in other folders →`;
    seq.push({ id: 'morefolders', sig: txt, make: () => {
      const more = el('div', 'searchmore', txt);
      more.title = 'Show agents from every folder in this window (switch it back in the workspace menu, top left)';
      more.onclick = () => setAllFolders(true);
      return more;
    } });
  }

  /* ONE path, keyed by id — there is no "the order changed, throw it all away"
     any more. With the default sort (newest activity) a working agent moves in
     the order on nearly every payload, so that branch was the NORMAL case: 236
     nodes destroyed and rebuilt every 1.5 seconds, taking the hover state, the
     scroll position and any click in flight with them. Reusing a node and
     moving it is a pointer swap; building one is fifteen elements. */
  const before = new Map<string, SeqItem>(LIST_SEQ.map((x): [string, SeqItem] => [x.id, x]));
  for (const x of seq) {
    const old = before.get(x.id);
    if (!old) { x.node = x.make(); continue; }
    before.delete(x.id);
    if (old.sig === x.sig) { x.node = old.node; continue; }
    if (rowHot(old.node)) { x.node = old.node; x.sig = old.sig; LIST_DEFERRED = true; continue; }
    x.node = x.make();
  }
  /* TAKE THE GONE ONES OUT FIRST, then walk the order. Both halves matter: a
     single archived row, swept out here, leaves every other node exactly where
     it already is and the walk below touches nothing. Without the sweep the
     walk meets the doomed node at position 3 and shoves all 427 rows behind it
     forward one place — measured 34ms per click, all of it moving nodes that
     were already in the right order. */
  const want = new Set<Node | undefined>(seq.map((x) => x.node));
  let removed = 0;
  for (const n of [...list.children]) if (!want.has(n)) { n.remove(); removed++; }
  let cur = list.firstChild;
  for (const x of seq) {
    if (cur === x.node) { cur = cur.nextSibling; continue; }
    if (x.node) list.insertBefore(x.node, cur);
  }
  if (removed && keep) list.scrollTop = keep;   // a write, never a read: see above
  LIST_SEQ = seq;

  const vis = AGENTS.filter(inFleet);   // pills = the fleet, list = the current room
  const n = (f: (a: Agent) => unknown) => vis.filter(f).length;
  const c = $('#counts'); c.textContent = '';
  const add = (t: string, cls?: string, fn?: () => void) => { const s = el('span', 'pill' + (cls ? ' ' + cls : '')); s.innerHTML = t; if (fn) { s.style.cursor = 'pointer'; s.onclick = fn; } c.appendChild(s); };
  const needs = n((x) => lane(x) === 'needs'), work = n((x) => lane(x) === 'working');
  const unread = n((x) => x.unread), alive = n((x) => x.alive && x.kind === 'background');
  if (needs) add(`<b>${needs}</b> need you`, 'hot');
  if (unread) add(`<b>${unread}</b> unread`, 'unreadpill');
  add(`<b>${work}</b> working`, work ? 'run' : '');
  add(`<b>${n((x) => lane(x) === 'done')}</b> done`);
  add(`<b>${alive}</b> live · ≈<b>${(alive * 0.46).toFixed(1)} GB</b>`);
  // a text filter narrows the list but not the fleet — say which is which
  if (q) add(`<b>${rows.length}</b> shown`, 'unreadpill');

  const arch = AGENTS.filter((a) => a.archived && inWorkspace(a)).length;
  const ab = $('#btnArchiveView');
  ab.textContent = ARCHIVE_VIEW ? `← Back (${arch})` : `Archive (${arch})`;
  ab.classList.toggle('on', ARCHIVE_VIEW);
  updateAmbient();
}

const ATTN_TITLE: Record<string, string> = { done: 'since it finished', failed: 'since it failed', needs: 'since it asked for you' };

/* The whole row is the agent's colour — asked for explicitly, and it also makes
   two rows in the same lane distinguishable at a glance, which a shared state
   colour never can. The state rides on the dot and the lane grouping. */
function agentRow(a: Agent, l: Lane) {
  const k = keyOf(a);
  const open = !!locate(k);
  const row = el('div', `row-agent ${l} ${patClass(a)}` + (open ? ' open' : ''));
  row.style.setProperty('--c', colorOf(a));

  if (a.unread) row.classList.add('unread');
  if (a.pinned) row.classList.add('pinned');
  // "open" and "focused" get their own marks. They used to be expressed as more
  // of the same colour the row already carried for identity, which read as
  // "unread" — one channel cannot mean three things.
  const paneIdx = PANE_IDX.get(k) ?? -1;
  if (paneIdx >= 0) row.classList.add('isopen');
  if (k === FOCUSED) row.classList.add('isfocused');

  const top = el('div', 'rtop');
  top.appendChild(el('span', `dot ${l}` + (a.alive ? '' : ' hollow')));
  top.appendChild(el('div', 'r-name', a.name || a.id || a.sessionId?.slice(0, 8) || '—'));
  if (paneIdx >= 0) {
    const b = el('span', 'openbadge', String(paneIdx + 1));
    b.title = k === FOCUSED ? 'Open — and where your cursor is' : `Open in pane ${paneIdx + 1} — the ⌖ button jumps there`;
    top.appendChild(b);
  }

  const acts = el('div', 'r-acts');
  /* POINTERDOWN, not click. A `click` is only delivered if the press and the
     release land on the SAME node — and this list redraws itself while you are
     aiming at it, so the release used to arrive at a fresh button and the
     action was silently dropped. Pressing is the decision; nothing here is
     destructive enough to need a release to confirm it. */
  const ico = (glyph: string | SVGElement, title: string, fn: () => void) => {
    const b = el('button', 'r-ico', typeof glyph === 'string' ? glyph : null); b.title = title;
    if (typeof glyph !== 'string') b.appendChild(glyph);
    b.onpointerdown = (e) => { e.stopPropagation(); e.preventDefault(); fn(); };
    b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); };
    acts.appendChild(b); return b;
  };
  if (!ARCHIVE_VIEW) {
    ico(locateIcon(), paneIdx >= 0
      ? `Show me pane ${paneIdx + 1} — scrolls there and flashes it`
      : 'Open it and scroll there',
      () => showPane(k));
    ico(mailIcon(a.unread), a.unread ? 'Mark read' : 'Mark unread',
      () => (a.unread ? markRead(k) : markUnread(k)));
    ico(pinIcon(a.pinned), a.pinned
      ? 'Unpin — it goes back to its place in the sort'
      : 'Pin to the top — it stays in sight while you work somewhere else',
      () => setPinned(k, !a.pinned));
    ico('⌫', PREFS.archiveStops && a.alive && TERMINAL.has(l)
      ? 'Archive — hides it and runs `claude stop` to free ~0.46 GB. The conversation is kept.'
      : 'Archive — hides it here. The conversation is kept.',
      () => setArchived(k, true));
  } else {
    ico('↩', 'Move back to the dashboard', () => setArchived(k, false));
  }
  top.appendChild(acts);
  /* No separate unread pip beside the buttons. The mail icon two pixels to its
     left already draws filled-vs-outline for exactly this, the whole row glows
     while unread, and the row is 330px wide — a third way of saying the same
     word was costing the name its last characters. */
  if (a.unread && ARCHIVE_VIEW) top.appendChild(el('span', 'unread-pip'));
  row.appendChild(top);

  if (l === 'working') {
    const act = el('div', 'r-act');
    act.appendChild(dotsEl());
    const t = el('span', 'acttext', activityText(a));
    t.dataset.live = k; t.title = TIMER_TITLE;
    act.appendChild(t);
    row.appendChild(act);
  }

  // last real output, so "still moving" is distinguishable from "wedged"
  const said = a.activity?.said;
  let d = said || a.detail || a.intent || '';
  /* When the hit is in the PROMPT rather than the name, show the piece of the
     prompt that matched instead of its first 190 characters. Otherwise the row
     that answers your search looks exactly like the twenty that do not. */
  let marked: boolean | null = null;
  if (QTOKENS.length) {
    const inName = QTOKENS.every((t) => String(a.name || '').toLowerCase().includes(t));
    if (!inName) {
      const snip = snippetFor(a, QTOKENS);
      if (snip) { d = snip; marked = true; }
    }
  }
  if (d) {
    const line = el('div', 'r-detail' + (said ? ' said' : '') + (marked ? ' hit' : ''));
    const text = d.replace(/\s+/g, ' ').slice(0, 190);
    if (marked) line.innerHTML = highlight(text, QTOKENS); else line.textContent = text;
    row.appendChild(line);
  }

  const meta = el('div', 'r-meta');
  if (a.waitingFor) meta.appendChild(el('span', 'badge-wait', a.waitingFor));
  if (l !== 'working' && shellNote(a)) {
    const sh = el('span', 'badge-shell', shellNote(a));
    sh.title = 'Its turn is over. Background shells are still running, which is why the daemon calls the process busy.';
    meta.appendChild(sh);
  }
  if (drafts.get(k)) meta.appendChild(el('span', 'badge-draft', 'draft'));
  meta.appendChild(el('span', 'tag', short(a.cwd).split('/').slice(-2).join('/') || '—'));
  // The time answers the same question the order does: how long since I gave it
  // this job — not how long since it last touched a file.
  const since = el('span', '', ago(ts(a)));
  // Written by the clock, not by a rebuild: this is the one thing on the row
  // that changes every second, and it used to redraw the whole row with it.
  if (ts(a)) since.dataset.ago = String(ts(a));
  since.title = attentionTs(a) > promptTs(a)
    ? ATTN_TITLE[lane(a)]
    : a.lastPromptAt ? 'since your last prompt' : 'since last change';
  meta.appendChild(since);
  row.appendChild(meta);

  /* THE CARD ITSELF IS NOT A BUTTON. It was one — the whole row opened the
     agent — and that is a 300×80px target sitting under three 24px ones you
     are trying to hit while the list reorders beneath your hand. Every miss
     opened a pane nobody asked for. Opening is what the ⌖ button is FOR, and
     it says so; the row is now only a place to read. */
  return row;
}
