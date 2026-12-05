import { $, el } from './dom.ts';

interface UsageReport {
  today: number; todayVsTypical: number; avgDay: number; typicalWeek: number; activeDays: number;
  weekUsedFrac: number; weekElapsedFrac: number; days: { day: string; out: number }[];
}

/* ------------------------------------------------------------------ usage */
/* Usage. The old strip said "1.0M · 10% of 10M" — a raw token count and a
   percentage of a number nobody recognises. This answers the question you
   actually have: am I ahead of my own pace for this week? */
const tok = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(1) + ' million' : n >= 1e3 ? (n / 1e3).toFixed(0) + ' thousand' : String(n);
let USAGE: UsageReport | null = null;

export async function loadUsage() {
  let u: UsageReport;
  try { u = await (await fetch('/api/usage')).json(); } catch { return; }
  USAGE = u;
  const used = Math.round(u.weekUsedFrac * 100);
  const gone = Math.round(u.weekElapsedFrac * 100);
  const lead = used - gone;

  const wrap = $('#usage'); wrap.textContent = '';
  const bar = el('div', 'ubar' + (lead > 10 ? ' over' : ''));
  const fill = el('div', 'ufill'); fill.style.width = Math.min(100, used) + '%';
  const mark = el('div', 'umark'); mark.style.left = Math.min(100, gone) + '%';
  mark.title = 'how far into the week you are';
  bar.append(fill, mark);

  wrap.append(
    el('span', 'ulabel', 'week'),
    el('b', null, used + '%'),
    bar,
    el('span', 'upct' + (lead > 10 ? ' over' : ''), `${gone}% elapsed`),
  );
  wrap.title = 'Click for details';
  wrap.onclick = toggleUsagePanel;
}

function toggleUsagePanel() {
  const old = $('#usagepanel');
  if (old) { old.remove(); return; }
  const u = USAGE; if (!u) return;
  const used = Math.round(u.weekUsedFrac * 100), gone = Math.round(u.weekElapsedFrac * 100);
  const lead = used - gone;

  const p = el('div', 'usagepanel'); p.id = 'usagepanel';
  const row = (k: string, v: string, cls?: string) => { const r = el('div', 'urow'); r.append(el('span', 'uk', k), el('span', 'uv ' + (cls || ''), v)); p.appendChild(r); };

  p.appendChild(el('h4', null, 'This week'));
  row('Spent so far', `${used}% of a typical week`);
  row('Week elapsed', `${gone}%`);
  row('Pace', lead > 0 ? `${lead} points ahead` : `${-lead} points behind`, lead > 10 ? 'warn' : lead > 0 ? '' : 'good');

  p.appendChild(el('h4', null, 'Today'));
  row('Spent today', `${u.todayVsTypical.toFixed(2)}× a typical day`);
  row('Output tokens', tok(u.today));

  p.appendChild(el('h4', null, 'Your baseline'));
  row('Typical day', tok(u.avgDay));
  row('Typical week', tok(u.typicalWeek));
  row('Measured over', `${u.activeDays} active days of the last 28`);

  const chart = el('div', 'ubars');
  const max = Math.max(1, ...u.days.map((d) => d.out));
  for (const d of u.days) {
    const c = el('div', 'ubcol'); c.title = `${d.day}: ${tok(d.out)} output tokens`;
    const s = el('div', 'ub'); s.style.height = Math.max(2, Math.round((d.out / max) * 46)) + 'px';
    c.append(s, el('span', 'ubd', d.day.slice(8)));
    chart.appendChild(c);
  }
  p.append(el('h4', null, 'Last 14 days'), chart);

  p.appendChild(Object.assign(el('p', 'unote'), {
    textContent: 'Counted from your own transcripts. Anthropic’s real limit is not readable from this machine — there is no `claude usage` command and no quota file — so these percentages compare you against your own average, not against your plan.',
  }));
  document.body.appendChild(p);
  const r = $('#usage').getBoundingClientRect();
  p.style.top = (r.bottom + 8) + 'px';
  p.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!p.contains(e.target as Node) && !$('#usage').contains(e.target as Node)) { p.remove(); document.removeEventListener('pointerdown', off); }
  }), 0);
}
