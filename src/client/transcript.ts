import { el, esc } from './dom.ts';
import { findAgent, dotsEl, ago } from './format.ts';
import { lane } from './lanes.ts';
import { activityText, TIMER_TITLE } from './activity.ts';
import { md } from './markdown.ts';
import { paneKeys } from './layout.ts';
import { pushHistory, promptTextOf } from './drafts.ts';
import { openTerm } from './terminal.ts';
import { LAST_AGENTS_AT } from './live.ts';
import { PD, PREFS } from './state.ts';
import type { AskQuestion, TranscriptEvent } from './types.ts';

/* Shape of /api/transcript: a full read, a delta read, or an error. The error
   reply carries an empty `events` and no `size`, and it is returned before
   `size` is read. */
interface TranscriptResponse {
  error?: string;
  delta?: boolean;
  truncated?: boolean;
  offset?: number;
  size: number;
  events: TranscriptEvent[];
}
interface TimelineRow { at?: number | string | null; state: string | null; detail?: string | null; text?: string | null }

/* ------------------------------------------------------------- transcript */
export const atBottom = (p: HTMLElement) => p.scrollHeight - p.scrollTop - p.clientHeight < 140;

export async function loadTab(key: string) {
  const st = PD.get(key), a = findAgent(key);
  if (!st || !a || !st.body || !st.foot) return;
  st.body.textContent = '';
  st.foot.textContent = '';
  st.navIdx = null; paintNav(key);
  if (st.tab === 'timeline') return loadTimeline(key);
  if (st.tab === 'intent') {
    const d = el('div', 'md'); d.innerHTML = a.intent ? md(a.intent) : '<p class="nores">No stored brief.</p>';
    st.body.appendChild(d); return;
  }
  if (!a.sessionId) { st.body.appendChild(el('div', 'nores', 'No transcript yet.')); return; }

  st.tailSession = a.sessionId; st.tailOffset = 0; st.loading = true;
  st.history = []; st.histIdx = null; st.histStash = null;
  st.seen = new Set();   // transcript line ids already on screen
  st.body.appendChild(el('div', 'nores', 'loading…'));
  let data: TranscriptResponse;
  try { data = await (await fetch(`/api/transcript?session=${encodeURIComponent(a.sessionId)}`)).json(); }
  catch (e) { st.body.textContent = 'Error: ' + (e instanceof Error ? e.message : String(e)); st.loading = false; return; }
  st.loading = false;
  st.body.textContent = '';
  if (data.error) { st.body.appendChild(el('div', 'nores', data.error)); return; }
  st.tailOffset = data.offset || data.size || 0;
  if (data.truncated) st.body.appendChild(el('div', 'nores', `Showing the end of ${(data.size / 1e6).toFixed(1)} MB.`));
  for (const ev of data.events) {
    if (!unseen(st.seen, ev)) continue;
    st.body.appendChild(renderMsg(ev));
    if (ev.ts) st.lastEventTs = Date.parse(ev.ts);
    if (ev.role === 'user' && ev.prompt) pushHistory(st, promptTextOf(ev));
  }
  paintFoot(key); applyAnswersOnly();
  st.body.scrollTop = st.body.scrollHeight;
  st.navIdx = null; paintNav(key);
}

/* A LINE IS DRAWN ONCE. The tail is asked for from three places — its own
   2 s clock, every agents payload, and the tab coming back — and they raced:
   two calls in flight from the SAME offset both got the same delta and both
   appended it, so an answer showed two, three, four times over. The transcript
   itself never repeats a line (measured over 10,456 assistant lines: zero
   consecutive duplicates), so the id of the line is the whole truth: seen it,
   skip it. Two genuinely separate answers with the same words have two ids
   and both stay. */
function unseen(seen: Set<string>, ev: TranscriptEvent) {
  if (!ev.uuid) return true;
  if (seen.has(ev.uuid)) return false;
  seen.add(ev.uuid);
  return true;
}

export async function tailPane(key: string) {
  const st = PD.get(key), a = findAgent(key);
  if (!st || !a || !st.body || !st.seen || st.loading || st.tailing || st.tab !== 'chat') return;
  if (!a.sessionId || st.tailSession !== a.sessionId) return;
  // Skipping on size is an optimisation that borrows its truth from the agents
  // feed. When that feed is stale the shortcut is a lie, so it only applies
  // while the feed is demonstrably fresh.
  if (a.tsize != null && st.tailOffset != null && a.tsize <= st.tailOffset && Date.now() - LAST_AGENTS_AT < 6000) return;
  // One read in flight per pane. The id check below is the belt; this is the
  // braces — without it the second caller re-fetches the same bytes for nothing.
  st.tailing = true;
  const from = st.tailOffset, session = st.tailSession;
  let data: TranscriptResponse;
  try { data = await (await fetch(`/api/transcript?session=${encodeURIComponent(a.sessionId)}&from=${from}`)).json(); }
  catch { return; } finally { st.tailing = false; }
  if (!data || data.error || !data.delta) return;
  // The pane was reloaded or switched while we waited: this delta belongs to a
  // body that no longer exists.
  if (st.loading || st.tailSession !== session || st.tailOffset !== from) return;
  st.tailOffset = data.offset;
  if (!data.events?.length) return;
  const stick = atBottom(st.body);
  for (const ev of data.events) {
    if (!unseen(st.seen, ev)) continue;
    st.body.appendChild(renderMsg(ev, true));
    if (ev.ts) st.lastEventTs = Date.parse(ev.ts);
    if (ev.role === 'user' && ev.prompt) pushHistory(st, promptTextOf(ev));
  }
  paintFoot(key); applyAnswersOnly(); paintNav(key);
  if (stick) st.body.scrollTop = st.body.scrollHeight;
}

/* The foot always answers "is it still going?". The quiet states get a line
   too, because otherwise "finished" and "the UI is stuck" look identical. */
export function paintFoot(key: string) {
  const st = PD.get(key), a = findAgent(key);
  if (!st || !a || !st.foot || st.tab !== 'chat') return;
  const l = lane(a);
  // An auto-stop keeps the lane (see AUTO-STOP in server.mjs), so the guard has
  // to see it separately or the note would only appear after a reload.
  const fk = a.autoStoppedAt ? l + ':auto' : l;
  if (st.footLane === fk) return;
  st.footLane = fk;
  st.foot.textContent = '';
  const f = el('div', 'livefoot ' + l);
  if (l === 'working') {
    f.appendChild(dotsEl());
    const t = el('span', 'lf-text', activityText(a)); t.dataset.live = key; t.title = TIMER_TITLE;
    f.appendChild(t);
    const note = el('span', 'lf-hint', 'still working');
    note.dataset.foothint = key;
    f.appendChild(note);
  } else if (l === 'needs') {
    f.appendChild(el('span', 'lf-mark', '!'));
    f.appendChild(el('span', 'lf-text', a.waitingFor ? `Waiting on you — ${a.waitingFor}` : 'Waiting on you'));
    const b = el('button', 'btn primary small', 'Reply ⏎'); b.onclick = () => openTerm(key);
    f.appendChild(b);
  } else if (l === 'failed') { f.append(el('span', 'lf-mark', '×'), el('span', 'lf-text', 'Ended with an error')); }
  else if (l === 'stopped') { f.append(el('span', 'lf-mark', '■'), el('span', 'lf-text', 'Stopped. The conversation is kept.')); }
  else if (l === 'done') {
    f.appendChild(el('span', 'lf-mark', '✓'));
    // This foot is built ONCE per lane (see the footLane guard above), so the
    // "ago" cannot be baked into the string — it sat at "12s ago" for an hour.
    // The clock rides on the node and the 1s tick rewrites it.
    const at = a.laneAt || (a.updatedAt ? Date.parse(a.updatedAt) : 0);
    const t = el('span', 'lf-text', 'Finished');
    if (at) { t.textContent = `Finished · ${ago(at)} ago`; t.dataset.ago = String(at); t.dataset.agoPrefix = 'Finished · '; t.dataset.agoSuffix = ' ago'; }
    f.appendChild(t);
  }
  else { f.append(el('span', 'lf-mark', '·'), el('span', 'lf-text', a.alive ? 'Idle — waiting for your next prompt' : 'Process exited. Reply to wake it.')); }
  if (a.autoStoppedAt && (l === 'done' || l === 'needs')) {
    const h = el('span', 'lf-hint', 'stopped to free RAM · reply resumes it');
    h.title = `Auto-stopped ${ago(a.autoStoppedAt)} ago. The conversation is kept.`;
    f.appendChild(h);
  }
  st.foot.appendChild(f);
}

/* ------------------------------------------------------- jump to my prompts */
/* A long transcript is mostly tool traffic. The two questions you ask of it
   constantly are "what did I ask?" and "where does it stand right now?", so
   both get a control instead of a scroll wheel: ↑ walks back through your own
   turns, ↓ walks forward and — past the last one — lands on the live end.
   The list is queried from the DOM every time instead of being cached, so
   messages that arrive while you are reading are simply part of it. */
const promptEls = (key: string): HTMLElement[] => [...(PD.get(key)?.body?.querySelectorAll<HTMLElement>('.msg.user.prompt') || [])];

export function paintNav(key: string) {
  const st = PD.get(key); if (!st?.navPos) return;
  const n = promptEls(key).length;
  const at = st.navIdx;
  const end = at == null;
  st.navPos.textContent = !n ? '–' : end ? String(n) : `${at + 1}/${n}`;
  st.navPos.classList.toggle('atend', end);
  st.navPos.title = !n ? 'No prompts of yours in the part loaded here'
    : end ? `At the live end · ${n} prompt${n === 1 ? '' : 's'} above`
    : `Your prompt ${at + 1} of ${n}`;
  if (st.navUp) st.navUp.disabled = !n || at === 0;
  if (st.navDown) st.navDown.disabled = !n && end;
}

export function jumpPrompt(key: string, dir: number) {
  const st = PD.get(key); if (!st || !st.body || st.tab !== 'chat') return;
  const body = st.body;
  const list = promptEls(key);
  const toEnd = () => { st.navIdx = null; st.navTop = null; body.scrollTop = body.scrollHeight; paintNav(key); };
  if (!list.length) return toEnd();
  let i = st.navIdx;
  if (dir < 0) i = (i == null) ? list.length - 1 : Math.max(0, i - 1);
  else if (i == null || i >= list.length - 1) return toEnd();
  else i += 1;
  st.navIdx = i;
  const target = list[i];
  // Positioned by live rectangles, not offsetTop: the body is not guaranteed to
  // be the offset parent, and `Answers only` can hide messages in between.
  const br = st.body.getBoundingClientRect(), tr = target.getBoundingClientRect();
  st.body.scrollTop += tr.top - br.top - 12;
  st.navTop = st.body.scrollTop;   // the pixel that proves the next scroll was ours
  target.classList.remove('jumped'); void target.offsetWidth; target.classList.add('jumped');
  paintNav(key);
}

export function applyAnswersOnly() {
  const on = !!PREFS.answersOnly;
  for (const k of paneKeys()) {
    const st = PD.get(k); if (!st?.body) continue;
    st.body.classList.toggle('textonly', on);
    const btn = st.tabs?.querySelector('.tabtoggle');
    if (btn) btn.classList.toggle('active', on);
    if (on && !st.body.querySelector('.msg:not(.notext)')) {
      if (!st.body.querySelector('.emptyfilter')) st.body.appendChild(el('div', 'nores emptyfilter', 'No written answers in the part loaded here.'));
    } else st.body.querySelector('.emptyfilter')?.remove();
  }
}

function renderMsg(ev: TranscriptEvent, isNew?: boolean) {
  const onlyToolResults = ev.role === 'user' && ev.blocks.every((b) => b.t === 'tool_result');
  const role = onlyToolResults ? 'tool' : ev.role;
  // A question and a plan-for-approval carry no `text` block, so both used to be
  // filed as plumbing: greyed, folded shut, and — worst of all — HIDDEN by
  // `Answers only`, the switch whose whole job is to leave only what matters.
  // Measured on one real session: 442 messages, 384 of them tool-only, 77% of
  // the scroll height collapsed tool rows, and the one message that asked the
  // user a question sat in there as row 385.
  const asks = ev.blocks.some((b) => b.t === 'tool_use' && (b.ask || b.plan));
  const answers = ev.blocks.some((b) => b.t === 'tool_result' && ASK_IDS.has(b.forId));
  // "carries words" is the thing the filter keeps — a message made only of tool
  // calls is context no matter which role it came from
  const hasText = ev.blocks.some((b) => b.t === 'text') || asks || answers;
  for (const b of ev.blocks) if (b.t === 'tool_use' && b.ask && b.id) ASK_IDS.add(b.id);
  // `.prompt` is the server's verdict on "you actually typed this" — the jumper
  // and the gutter dot both read it, so they can never disagree.
  const mine = role === 'user' && ev.prompt;
  const m = el('div', `msg ${role}${mine ? ' prompt' : ''}${hasText ? '' : ' notext'}${asks ? ' asks' : ''}${answers ? ' answers' : ''}${ev.sidechain ? ' side' : ''}${isNew ? ' fresh' : ''}`);
  const head = el('div', 'msg-head');
  head.appendChild(el('span', 'who', role === 'user' ? 'You' : role === 'assistant' ? 'Claude' : role === 'tool' ? 'Tool' : role === 'summary' ? 'Context carried over' : 'System'));
  if (ev.sidechain) head.appendChild(el('span', '', 'subagent'));
  if (ev.ts) head.appendChild(el('span', '', new Date(ev.ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })));
  m.appendChild(head);
  const b = el('div', 'bubble');
  // The carry-over is context, not a turn: folded shut, so it costs one line
  // instead of a screenful pretending to be something you said.
  if (role === 'summary') {
    const txt = ev.blocks.map((x) => ('text' in x && x.text) || '').join('\n');
    b.appendChild(fold('tool', 'Summary of the earlier conversation', txt, `${txt.split('\n').length} lines`));
    m.appendChild(b);
    return m;
  }
  for (const bl of ev.blocks) {
    if (bl.t === 'text') { const d = el('div', 'md'); d.innerHTML = md(bl.text); b.appendChild(d); }
    else if (bl.t === 'thinking') b.appendChild(fold('think', 'thought', bl.text));
    else if (bl.t === 'tool_use' && bl.ask) b.appendChild(askCard(bl.ask));
    else if (bl.t === 'tool_use' && bl.plan) b.appendChild(planCard(bl.plan));
    else if (bl.t === 'tool_use') b.appendChild(fold('tool', bl.name, bl.input, 'call'));
    else if (bl.t === 'tool_result' && ASK_IDS.has(bl.forId)) b.appendChild(answerCard(bl.text));
    else if (bl.t === 'tool_result') b.appendChild(fold('tool', bl.isError ? 'Error' : 'Result', bl.text, `${bl.text.split('\n').length} lines`, bl.isError));
    else if (bl.t === 'image') b.appendChild(el('div', 'r-meta', '[image]'));
  }
  m.appendChild(b);
  return m;
}

/* Which tool_use ids were questions. Filled while rendering, read one message
   later when the answer arrives — which works for a full load and for a delta
   that splits the two, because the pairing is by id, not by adjacency. */
const ASK_IDS = new Set<string | null>();

function askCard(questions: AskQuestion[]) {
  const d = el('div', 'askcard');
  d.appendChild(el('div', 'ask-tag', 'Waiting on you'));
  for (const q of questions) {
    const h = el('div', 'ask-q');
    if (q.header) h.appendChild(el('span', 'ask-chip', q.header));
    h.appendChild(el('span', 'ask-qtext', q.q));
    d.appendChild(h);
    for (const o of q.options || []) {
      const row = el('div', 'ask-opt');
      row.appendChild(el('div', 'ask-label', o.label));
      if (o.desc) row.appendChild(el('div', 'ask-desc', o.desc));
      d.appendChild(row);
    }
    if (q.multi) d.appendChild(el('div', 'ask-note', 'Several answers possible.'));
  }
  // Deliberately not clickable: answering here would be a second way to drive
  // the agent, and this window only ever watches.
  d.appendChild(el('div', 'ask-note', 'Answer in Claude Code — this view only shows it.'));
  return d;
}
function planCard(text: string) {
  const d = el('div', 'askcard plan');
  d.appendChild(el('div', 'ask-tag', 'Plan for your approval'));
  const md_ = el('div', 'md'); md_.innerHTML = md(text); d.appendChild(md_);
  return d;
}
function answerCard(text: string) {
  const d = el('div', 'answercard');
  d.appendChild(el('div', 'ask-tag', 'Your answer'));
  d.appendChild(Object.assign(el('div', 'ans-text'), { textContent: text }));
  return d;
}
function fold(kind: 'tool' | 'think', title: string, body: string, sub?: string, isError?: boolean) {
  const d = el('details', 'tool ' + (kind === 'think' ? 'think' : ''));
  const s = el('summary');
  s.innerHTML = `<span class="${isError ? 'toolerr' : 'toolname'}">${esc(title)}</span>` + (sub ? `<span>${esc(sub)}</span>` : '');
  d.append(s, Object.assign(el('pre'), { textContent: body }));
  return d;
}

async function loadTimeline(key: string) {
  const st = PD.get(key), a = findAgent(key);
  if (!st?.body) return;
  if (!a?.id) { st.body.appendChild(el('div', 'nores', 'Background agents only.')); return; }
  const { rows }: { rows: TimelineRow[] } = await (await fetch('/api/timeline?id=' + encodeURIComponent(a.id))).json();
  if (!rows.length) { st.body.appendChild(el('div', 'nores', 'No state changes yet.')); return; }
  for (const row of rows.slice().reverse()) {
    const tr = el('div', 'tl-row');
    const w = el('div');
    w.appendChild(el('div', 'tl-when', row.at ? new Date(row.at).toLocaleString('en-GB') : ''));
    w.appendChild(el('div', 'tl-state ' + (row.state || ''), row.state || ''));
    const d = el('div', 'md'); d.innerHTML = md(row.detail || row.text || '');
    tr.append(w, d); st.body.appendChild(tr);
  }
}
