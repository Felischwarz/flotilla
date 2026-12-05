import { $, el } from './dom.ts';

type Light = 'red' | 'amber' | 'green';
interface CtxSummary {
  worstLight: Light; worstTok: number; worstProject: string | null; liveAgents: number; boilerplate: number;
}
interface CtxFile { path: string; why: string; bytes: number }
interface CtxSession { live: boolean; frac: number; ctx: number; window: number; model: string | null }
interface CtxProject {
  light: Light; name: string; baselineTok: number; growWeek: number | null; weekAgo: number | null;
  history: [string, number][]; files: CtxFile[]; sessions: CtxSession[];
}
interface CtxServer { port: number; pids: number[] }
interface ContextReport { summary: CtxSummary; projects: CtxProject[]; servers: CtxServer[] }

/* ---------------------------------------------------------------- context */
/* The context budget. Two costs that get confused constantly:

   BASELINE — what every session of a project pays before it reads a line of
              code (CLAUDE.md + its @-imports + the memory index). Knowable
              exactly, and the one that creeps: a paragraph a day, invisible,
              charged to every agent forever.

   LIVE     — what a running session is carrying right now, taken from the last
              message's usage. Not an estimate; it is what the API was billed.

   The light is on the BASELINE, judged by absolute size and by growth — not by
   percent of window. With a 1M window a 29k baseline is 3% and would glow green
   forever while still costing 29k on every session of every agent. */
let CTX: ContextReport | null = null;

const ctxTok = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);

export async function loadContext() {
  let c: ContextReport;
  try { c = await (await fetch('/api/context')).json(); } catch { return; }
  CTX = c;
  const s = c.summary || {};
  const wrap = $('#ctx'); if (!wrap) return;
  wrap.textContent = '';
  wrap.append(
    el('span', 'ctx-lamp ' + (s.worstLight || 'green')),
    el('span', null, 'context'),
    el('b', null, ctxTok(s.worstTok || 0)),
  );
  wrap.title = s.worstProject
    ? `${s.worstProject}: ${(s.worstTok || 0).toLocaleString()} tokens loaded into every session — click for the breakdown`
    : 'Click for the breakdown';
  wrap.onclick = toggleCtxPanel;
  if ($('#ctxpanel')) { $('#ctxpanel').remove(); toggleCtxPanel(); }
  // Deep link: /#context opens the panel straight away. Also what makes the
  // panel reachable in a headless check, where nobody can click.
  if (location.hash === '#context' && !$('#ctxpanel')) toggleCtxPanel();
}

function lamp(cls?: Light) { const n = el('span', 'lamp'); n.style.background = `var(--${cls === 'red' ? 'stop' : cls === 'amber' ? 'wait' : 'go'})`; return n; }

function toggleCtxPanel() {
  const old = $('#ctxpanel');
  if (old) { old.remove(); return; }
  const c = CTX; if (!c) return;
  const s = c.summary || {};

  const p = el('div', 'ctxpanel'); p.id = 'ctxpanel';

  // ---- headline: the worst offender, big ----
  const head = el('div', 'ctxhead');
  head.append(lamp(s.worstLight));
  const hb = el('div');
  hb.append(
    el('div', 'big', `${ctxTok(s.worstTok || 0)} tokens`),
    el('div', 'sub', s.worstProject
      ? `loaded into every ${s.worstProject} session, before any work`
      : 'no project measured yet'),
  );
  head.appendChild(hb);
  p.appendChild(head);

  // ---- per project ----
  p.appendChild(el('h4', null, 'Baseline per project'));
  for (const pr of c.projects) {
    const r = el('div', 'ctxrow');
    r.appendChild(lamp(pr.light));
    r.appendChild(el('span', 'nm', pr.name));
    r.appendChild(el('span', 'tk', ctxTok(pr.baselineTok)));
    const g = pr.growWeek;
    const d = el('span', 'dl ' + (g == null ? 'flat' : g > 0.02 ? 'up' : g < -0.02 ? 'down' : 'flat'),
      g == null ? '—' : (g > 0 ? '+' : '') + Math.round(g * 100) + '% 7d');
    d.title = pr.weekAgo ? `was ${pr.weekAgo.toLocaleString()} tokens a week ago` : 'no earlier sample yet — the trend starts today';
    r.appendChild(d);
    r.style.cursor = 'pointer';
    r.onclick = () => { p.remove(); showCtxProject(pr); };
    p.appendChild(r);
  }

  // ---- concurrency: what many agents actually costs ----
  if (s.liveAgents > 0) {
    p.appendChild(el('h4', null, 'Right now'));
    const row = (k: string, v: string) => { const r = el('div', 'urow'); r.append(el('span', 'uk', k), el('span', 'uv', v)); p.appendChild(r); };
    row('Live agents', String(s.liveAgents));
    row('Boilerplate in flight', ctxTok(s.boilerplate) + ' tokens');
    if (s.liveAgents > 1) {
      p.appendChild(Object.assign(el('div', 'ctxwarn'), {
        textContent: `Every agent pays its repo's baseline in full — the files are re-sent per session, never shared between them. `
          + `${s.liveAgents} agents currently carry ${ctxTok(s.boilerplate)} tokens of identical text.`,
      }));
    }
  }

  // ---- dev servers: the other multi-agent waste ----
  const srv = c.servers || [];
  if (srv.length) {
    p.appendChild(el('h4', null, 'Dev servers listening'));
    const line = el('div', 'ctxfile');
    line.appendChild(Object.assign(el('span', 'fn'), { textContent: srv.map((x) => x.port).join(' · ') }));
    line.appendChild(el('span', 'fb', String(srv.length)));
    p.appendChild(line);
    const dupes = srv.filter((x) => x.pids.length > 1);
    p.appendChild(Object.assign(el('p', 'ctxnote'), {
      textContent: dupes.length
        ? `${dupes.length} port(s) served by more than one process — likely orphans from earlier agents.`
        : 'These cost CPU and RAM, not tokens. One shared server per repo is the cheap setup; a pile of orphans is the expensive one.',
    }));
  }

  p.appendChild(Object.assign(el('p', 'ctxnote'), {
    textContent: 'Baseline is measured from disk (CLAUDE.md, its @-imports, the memory index) at ~4 bytes per token. '
      + 'Window size is not readable from this machine, so it is taken from the largest context each model has actually reached in your own transcripts.',
  }));

  document.body.appendChild(p);
  const r = $('#ctx').getBoundingClientRect();
  p.style.top = (r.bottom + 8) + 'px';
  p.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!p.contains(e.target as Node) && !$('#ctx').contains(e.target as Node)) { p.remove(); document.removeEventListener('pointerdown', off); }
  }), 0);
}

/** Drill-down: WHICH file is the bloat, and what the live sessions carry. */
function showCtxProject(pr: CtxProject) {
  const p = el('div', 'ctxpanel'); p.id = 'ctxpanel';

  const head = el('div', 'ctxhead');
  head.append(lamp(pr.light));
  const hb = el('div');
  hb.append(el('div', 'big', `${ctxTok(pr.baselineTok)} tokens`), el('div', 'sub', pr.name + ' — every session'));
  head.appendChild(hb);
  p.appendChild(head);

  // history sparkline — the creep, made visible
  if (pr.history && pr.history.length > 1) {
    p.appendChild(el('h4', null, `Baseline over ${pr.history.length} days`));
    const max = Math.max(...pr.history.map(([, v]) => v)) || 1;
    const sp = el('div', 'ctxspark');
    pr.history.forEach(([day, v], i) => {
      const b = el('span', i === pr.history.length - 1 ? 'last' : null);
      b.style.height = Math.max(2, Math.round((v / max) * 26)) + 'px';
      b.title = `${day}: ${v.toLocaleString()} tokens`;
      sp.appendChild(b);
    });
    p.appendChild(sp);
  }

  p.appendChild(el('h4', null, 'What is in it'));
  const max = pr.files[0]?.bytes || 1;
  for (const f of pr.files) {
    const row = el('div', 'ctxfile');
    const bar = el('span', 'bar'); bar.style.width = Math.max(2, Math.round((f.bytes / max) * 70)) + 'px';
    row.append(bar,
      el('span', 'fn', f.path.split('/').pop()),
      el('span', 'fw', f.why),
      el('span', 'fb', ctxTok(Math.round(f.bytes / 4))));
    row.title = f.path;
    p.appendChild(row);
  }

  const live = (pr.sessions || []).filter((s) => s.live);
  if (live.length) {
    p.appendChild(el('h4', null, 'Live sessions — real fill'));
    for (const s of live) {
      const row = el('div', 'ctxsess');
      const track = el('div', 'track');
      const fill = el('div', 'fill' + (s.frac > 0.8 ? ' red' : s.frac > 0.5 ? ' amber' : ''));
      fill.style.width = Math.min(100, Math.round(s.frac * 100)) + '%';
      track.appendChild(fill);
      row.append(track, el('span', 'pc', `${ctxTok(s.ctx)} / ${ctxTok(s.window)}`));
      row.title = `${s.model} — ${s.ctx.toLocaleString()} tokens`;
      p.appendChild(row);
    }
  }

  const back = el('button', 'btn ghost small', '← all projects');
  back.style.marginTop = '12px';
  back.onclick = () => { p.remove(); toggleCtxPanel(); };
  p.appendChild(back);

  document.body.appendChild(p);
  const r = $('#ctx').getBoundingClientRect();
  p.style.top = (r.bottom + 8) + 'px';
  p.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!p.contains(e.target as Node) && !$('#ctx').contains(e.target as Node)) { p.remove(); document.removeEventListener('pointerdown', off); }
  }), 0);
}
