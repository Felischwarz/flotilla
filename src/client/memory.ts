import { $, el } from './dom.ts';
import { ago } from './format.ts';

interface MemSys {
  total: number; used: number; app: number; wired: number; compressed: number;
  cached: number; squeezed: number; swapTotal: number; swapUsed: number; pressure: number;
}
interface MemProc { name: string; bytes: number }
interface MemGroup { id: string; label: string; bytes: number; procs: number; top: MemProc[] }
interface MemProcs { at: number; footprint: boolean; total: number; groups: MemGroup[] }
interface MemAgent {
  id: string | null; name: string; hold: string | null; idleSince: number | null;
  stopAt: number | null; bytes: number | null;
}
interface AutoStop { min: number; waiting: boolean; rows: MemAgent[]; today?: { count: number; bytes: number } }
interface MemPayload { sys?: MemSys | null; procs?: MemProcs | null; autoStop?: AutoStop }
interface AutoStopReply { autoStop?: { min: number; waiting: boolean } }

/* ------------------------------------------------------------------ memory */
/* RAM. "How much is used" is the wrong question on a Mac — it reads nearly full
   all day, because macOS fills whatever it has. The question is how much is
   WANTED, by what KIND of thing, and how far past the RAM that is: everything
   right of the white line lives compressed or on disk, and that is the lag.
   So the bar is demand, the line is the RAM you have, and the agents that are
   finished but still sitting on it are listed with the minute they give it back. */
let MEM: MemPayload | null = null;
export let memTimer: ReturnType<typeof setInterval> | undefined;
const GIB = 1024 ** 3;
const gbN = (b?: number | null) => { const g = (b || 0) / GIB; return g >= 9.95 ? g.toFixed(0) : g.toFixed(1); };
const gbT = (b?: number | null) => gbN(b) + ' GB';
const mbT = (b: number) => (b >= GIB ? gbT(b) : Math.round((b || 0) / 1024 ** 2) + ' MB');
const minT = (ms: number) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const PRESSURE: Partial<Record<number, { cls: string; icon: string; text: string }>> = {
  1: { cls: 'good', icon: '✓', text: 'normal' },
  2: { cls: 'warn', icon: '▲', text: 'high — compressing and swapping' },
  4: { cls: 'crit', icon: '●', text: 'critical — swapping hard' },
};
const MEM_WHAT: Record<string, string> = {
  agents: 'The claude processes themselves, about 300 MB each. Finished agents count until they are stopped.',
  tools: 'What agents started: shells, test runs, MCP servers, dev servers, screenshot browsers.',
  chrome: 'Your browser. Every tab and extension is its own process.',
  cursor: 'The editor with its extensions and language servers.',
  other: 'Everything else that is open.',
  system: 'macOS itself: WindowServer, indexing, system services.',
};

export async function loadMemory(procs?: boolean) {
  let r: MemPayload;
  try { r = await (await fetch('/api/memory' + (procs ? '?procs=1' : ''))).json(); } catch { return; }
  MEM = { ...MEM, ...r };          // the strip's cheap answer must not erase the panel's
  paintMemStrip();
  if ($('#mempanel')) paintMemPanel();
}

function paintMemStrip() {
  const s = MEM?.sys, wrap = $('#mem');
  if (!s || !wrap) return;
  const tight = s.pressure >= 2;
  wrap.textContent = '';
  const bar = el('div', 'ubar' + (tight ? ' over' : ''));
  const fill = el('div', 'ufill'); fill.style.width = Math.min(100, (s.used / s.total) * 100) + '%';
  bar.appendChild(fill);
  wrap.append(el('span', 'ulabel', 'ram'), el('b', null, `${gbN(s.used)}/${gbN(s.total)} GB`), bar);
  if (s.swapUsed >= 0.5 * GIB) wrap.appendChild(el('span', 'upct' + (tight ? ' over' : ''), `+${gbT(s.swapUsed)} swap`));
  wrap.title = `${gbT(s.used)} of ${gbT(s.total)} in use, ${gbT(s.swapUsed)} swapped to disk, pressure ${PRESSURE[s.pressure]?.text || 'unknown'}. Click for what is using it.`;
  wrap.onclick = toggleMemPanel;
}

async function setAutoStop(patch: { min?: number; waiting?: boolean; now?: boolean }) {
  try {
    const r: AutoStopReply = await (await fetch('/api/autostop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })).json();
    if (MEM?.autoStop && r.autoStop) Object.assign(MEM.autoStop, r.autoStop);
    return r;
  } catch { return null; }
}

export function toggleMemPanel() {
  const old = $('#mempanel');
  if (old) { old.remove(); clearInterval(memTimer); memTimer = undefined; return; }
  const p = el('div', 'usagepanel mempanel'); p.id = 'mempanel';
  const data = el('div'); data.id = 'memdata';

  // Built once, only their values are refreshed: re-creating a <select> every
  // five seconds would snap it shut in your hand.
  const ctl = el('div', 'memctl');
  const line = el('label', 'memrow');
  const sel = el('select', 'memsel'); sel.id = 'memsel';
  for (const [v, t] of [[0, 'never'], [30, '30 min'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours']]) {
    const o = el('option', null, t); o.value = String(v); sel.appendChild(o);
  }
  sel.onchange = async () => { await setAutoStop({ min: Number(sel.value) }); loadMemory(true); };
  line.append(el('span', 'uk', 'Stop finished agents after'), sel);
  const wl = el('label', 'memrow memchk');
  const cb = el('input'); cb.type = 'checkbox'; cb.id = 'memwait';
  cb.onchange = async () => { await setAutoStop({ waiting: cb.checked }); loadMemory(true); };
  wl.append(cb, el('span', 'uk', 'Also agents that wait on your answer'));
  const btn = el('button', 'btn small'); btn.id = 'memnow';
  btn.onclick = async () => {
    const n = Number(btn.dataset.n || 0);
    if (!n || !confirm(`Stop ${n} finished agent${n > 1 ? 's' : ''} now? Their conversations are kept, Reply resumes them.`)) return;
    btn.disabled = true; btn.textContent = 'Stopping…';
    await setAutoStop({ now: true });
    loadMemory(true);
  };
  const today = el('div', 'memtoday'); today.id = 'memtoday';
  ctl.append(el('h4', null, 'Auto-stop'), line, wl, btn, today, Object.assign(el('p', 'unote'), {
    textContent: 'A stopped agent keeps its whole conversation and Reply resumes it where it was. After an hour idle its prompt cache has expired anyway, so resuming costs no extra tokens. Never stopped: agents that are working, have shells or subagents running, are pinned, or are open in a terminal.',
  }));

  p.append(data, ctl);
  document.body.appendChild(p);
  const r = $('#mem').getBoundingClientRect();
  p.style.top = (r.bottom + 8) + 'px';
  p.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  paintMemPanel();
  loadMemory(true);
  memTimer = setInterval(() => { if (!document.hidden) loadMemory(true); }, 5000);
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!p.isConnected) { document.removeEventListener('pointerdown', off); return; }
    if (!p.contains(e.target as Node) && !$('#mem').contains(e.target as Node)) {
      p.remove(); clearInterval(memTimer); memTimer = undefined;
      document.removeEventListener('pointerdown', off);
    }
  }), 0);
}

function paintMemPanel() {
  const data = $('#memdata'); if (!data) return;
  hideMemTip();
  const s = MEM?.sys, pr = MEM?.procs, as = MEM?.autoStop;
  data.textContent = '';
  if (!s) { data.appendChild(el('div', 'memloading', 'Reading memory…')); return; }

  // ---- headline: demand against the RAM there is ----
  const head = el('div', 'memhead');
  if (pr) {
    const over = pr.total - s.total;
    head.append(el('div', 'big', gbT(pr.total)), el('div', 'sub', over > 0
      ? `wanted by all programs, ${gbT(over)} more than the ${gbT(s.total)} this Mac has`
      : `wanted by all programs, of ${gbT(s.total)}`));
  } else {
    head.append(el('div', 'big', gbT(s.used)), el('div', 'sub', `in use of ${gbT(s.total)} · measuring what uses it (a few seconds on a busy Mac)`));
  }
  data.appendChild(head);
  if (pr) data.appendChild(memStack(pr, s));

  // ---- the machine's own verdict ----
  data.appendChild(el('h4', null, 'The Mac right now'));
  const row = (k: string, v: string | Node, cls?: string | null, title?: string) => {
    const r = el('div', 'urow'); if (title) r.title = title;
    r.append(el('span', 'uk', k), typeof v === 'string' ? el('span', 'uv ' + (cls || ''), v) : v);
    data.appendChild(r);
  };
  const pz = PRESSURE[s.pressure] || { cls: '', icon: '?', text: 'unknown' };
  const pv = el('span', 'uv memst');
  pv.append(el('span', 'memst-ic ' + pz.cls, pz.icon), document.createTextNode(pz.text));
  row('Memory pressure', pv, null, 'macOS\'s own verdict (kern.memorystatus_vm_pressure_level), not a threshold of ours.');
  row('In RAM', `${gbT(s.used)} of ${gbT(s.total)}`, null,
    `apps ${gbT(s.app)} · compressed ${gbT(s.compressed)} · macOS ${gbT(s.wired)} · file cache ${gbT(s.cached)}`);
  if (s.squeezed > 0) row('Compressed', `${gbT(s.squeezed)} squeezed into ${gbT(s.compressed)}`, null,
    'Pages macOS packed to make room. Unpacking them costs CPU every time they are touched.');
  row('Swapped to disk', `${gbT(s.swapUsed)} of ${gbT(s.swapTotal)}`, s.swapUsed > s.swapTotal * 0.5 ? 'warn' : '');

  // ---- agents, and when each one gives its RAM back ----
  if (as) {
    const now = Date.now();
    const rows = as.rows.slice().sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
    const idle = rows.filter((x) => !x.hold);
    const idleBytes = idle.reduce((sum, x) => sum + (x.bytes || 0), 0);
    data.appendChild(el('h4', null, `Agents in memory · ${rows.length}`));
    if (idle.length) {
      data.appendChild(el('div', 'memidle', `${idle.length} finished and idle${idleBytes ? `, holding ${gbT(idleBytes)}` : ''}`));
    }
    const list = el('div', 'memagents');
    const SHOW = 12;
    for (const x of rows.slice(0, SHOW)) {
      const r = el('div', 'memagent' + (x.hold ? '' : ' idle'));
      const when = x.hold
        ? x.hold
        : !as.min ? 'finished · auto-stop off'
        : (x.stopAt ?? 0) <= now ? 'stops at the next check'
        : `stops in ${minT((x.stopAt ?? 0) - now)}`;
      const nm = el('span', 'mem-name', x.name);
      nm.title = `${x.name}${x.id ? ' · #' + x.id : ''}${x.idleSince ? ` · last activity ${ago(x.idleSince)} ago` : ''}`;
      r.append(nm, el('span', 'mem-when', when), el('span', 'mem-size', x.bytes == null ? '…' : mbT(x.bytes)));
      list.appendChild(r);
    }
    if (rows.length > SHOW) list.appendChild(el('div', 'memmore', `+${rows.length - SHOW} more`));
    data.appendChild(list);

    // controls: values only
    const sel = $<HTMLSelectElement>('#memsel'), cb = $<HTMLInputElement>('#memwait'), btn = $<HTMLButtonElement>('#memnow'), today = $('#memtoday');
    if (sel && document.activeElement !== sel) {
      if (![...sel.options].some((o) => Number(o.value) === as.min)) {
        const o = el('option', null, `${as.min} min`); o.value = String(as.min); sel.appendChild(o);
      }
      sel.value = String(as.min);
    }
    if (cb) cb.checked = Boolean(as.waiting);
    if (btn) {
      btn.dataset.n = String(idle.length);
      btn.disabled = idle.length === 0;
      btn.textContent = idle.length ? `Stop ${idle.length} now${idleBytes ? ' · ' + gbT(idleBytes) : ''}` : 'Nothing finished to stop';
    }
    if (today) {
      const t = as.today || { count: 0, bytes: 0 };
      today.textContent = t.count ? `Stopped today: ${t.count} agent${t.count > 1 ? 's' : ''}${t.bytes ? `, about ${gbT(t.bytes)} back` : ''}` : 'Nothing stopped today yet';
    }
  }
  if (pr) {
    const age = Math.round((Date.now() - pr.at) / 1000);
    data.appendChild(el('div', 'memfoot', `Per-program numbers are ${age < 5 ? 'fresh' : age + 's old'}${pr.footprint ? '' : ' · the per-process scan (top) failed, showing resident size instead (too low under pressure)'}`));
  }
}

function memStack(pr: MemProcs, s: MemSys) {
  const wrap = el('div', 'memchart');
  const scale = Math.max(pr.total, s.total) || 1;
  const track = el('div', 'memtrack');
  const bar = el('div', 'memstack');
  bar.style.width = (pr.total / scale) * 100 + '%';
  for (const g of pr.groups) {
    if (g.bytes <= 0) continue;
    const seg = el('div', 'memseg');
    seg.style.flex = `${g.bytes} 1 0`;
    seg.style.background = `var(--mem-${g.id})`;
    seg.onpointerenter = () => showMemTip(seg, g, pr.total);
    seg.onpointerleave = hideMemTip;
    bar.appendChild(seg);
  }
  const line = el('div', 'memline'); line.style.left = (s.total / scale) * 100 + '%';
  line.appendChild(el('span', 'memline-label', `${gbN(s.total)} GB RAM`));
  track.append(bar, line);
  wrap.appendChild(track);
  if (pr.total > s.total) wrap.appendChild(el('div', 'memover', 'right of the line: compressed or on disk'));

  // The legend is the table: every value is here, the bar only shows the shape.
  const leg = el('div', 'memlegend');
  for (const g of pr.groups) {
    const r = el('div', 'memleg');
    const sw = el('span', 'memsw'); sw.style.background = `var(--mem-${g.id})`;
    r.append(sw, el('span', 'uk', g.label), el('span', 'uv', gbT(g.bytes)));
    r.onpointerenter = () => showMemTip(r, g, pr.total);
    r.onpointerleave = hideMemTip;
    leg.appendChild(r);
  }
  wrap.appendChild(leg);
  return wrap;
}

function showMemTip(anchor: HTMLElement, g: MemGroup, total: number) {
  const p = $('#mempanel'); if (!p) return;
  let tip = $('#memtip');
  if (!tip) { tip = el('div', 'memtip'); tip.id = 'memtip'; p.appendChild(tip); }
  tip.textContent = '';
  tip.append(el('div', 'memtip-h', `${g.label} · ${gbT(g.bytes)} · ${Math.round((g.bytes / total) * 100)}%`));
  for (const t of g.top) {
    const r = el('div', 'urow'); r.append(el('span', 'uk', t.name), el('span', 'uv', mbT(t.bytes)));
    tip.appendChild(r);
  }
  tip.append(el('div', 'memtip-s', `${g.procs} processes. ${MEM_WHAT[g.id] || ''}`));
  const pb = p.getBoundingClientRect(), ab = anchor.getBoundingClientRect();
  tip.style.top = (ab.bottom - pb.top + p.scrollTop + 6) + 'px';
  tip.style.left = Math.max(8, Math.min(pb.width - 268, ab.left - pb.left)) + 'px';
  tip.hidden = false;
}
function hideMemTip() { const t = $('#memtip'); if (t) t.hidden = true; }
