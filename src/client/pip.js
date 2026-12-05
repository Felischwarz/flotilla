import { el, $ } from './dom.js';
import { updateAmbient } from './sound.js';
import { LAST_STREAM_AT } from './live.js';

/* ------------------------------------------------------- the second monitor */
/* A small always-on-top window you drag onto whichever screen you are working
   on. It is Document Picture-in-Picture: a real OS window that floats above
   Cursor, the terminal, everything — so it keeps answering "where is my fleet?"
   while the tab itself is buried or on a monitor you are not looking at.

   It is READ-ONLY on purpose. Clicking it brings this tab forward and does
   nothing else: no marking read, no steering. */
export let PIP = null;
export const pipOpen = () => Boolean(PIP && !PIP.win.closed);

const PIP_ROWS = [
  ['needs',   'need you'],
  ['working', 'running'],
  ['done',    'finished while away'],
];

export async function openPip() {
  if (pipOpen()) { try { PIP.win.focus(); } catch {} return; }
  if (!('documentPictureInPicture' in window)) return;
  let win;
  try {
    win = await documentPictureInPicture.requestWindow({ width: 216, height: 126 });
  } catch { return; }   // no gesture, or the browser said no — nothing to repair

  // Same stylesheet as the app, so the mini window cannot drift into its own
  // little design. It is one cached file.
  win.document.head.appendChild(Object.assign(win.document.createElement('link'),
    { rel: 'stylesheet', href: '/style.css' }));
  win.document.title = 'flotilla';
  const card = el('div', 'pipcard');
  const rows = {};
  for (const [k, label] of PIP_ROWS) {
    const r = el('div', 'piprow ' + k);
    const n = el('b', 'pipnum', '0');
    r.appendChild(el('i', 'pipdot'));
    r.appendChild(n);
    r.appendChild(el('span', 'piplabel', label));
    card.appendChild(r);
    rows[k] = { root: r, num: n };
  }
  const foot = el('div', 'pipfoot', 'live');
  card.appendChild(foot);
  win.document.body.className = 'pipbody';
  win.document.body.appendChild(card);
  // Click = come to the tab. The window is a signal, not a control surface.
  win.document.body.addEventListener('click', () => { try { window.focus(); } catch {} });
  win.addEventListener('pagehide', () => { PIP = null; paintPipBtn(); });

  PIP = { win, rows, foot, last: '' };
  paintPipBtn();
  updateAmbient();          // never show an empty window for one payload's wait
}

export function paintPip(counts) {
  if (!pipOpen()) return;
  /* Silence is ambiguous — the stream sends nothing when nothing changes. Only
     a missing heartbeat proves the numbers stopped being true, and stale
     numbers you cannot tell from live ones are worse than no window at all. */
  const live = Date.now() - LAST_STREAM_AT < 45000;
  const sig = `${counts.needs}/${counts.working}/${counts.done}/${live}`;
  if (sig === PIP.last) return;
  PIP.last = sig;
  for (const [k] of PIP_ROWS) {
    PIP.rows[k].num.textContent = String(counts[k]);
    PIP.rows[k].root.classList.toggle('zero', counts[k] === 0);
  }
  PIP.foot.textContent = live ? 'live' : 'not live — check the tab';
  PIP.win.document.body.classList.toggle('stale', !live);
}

function paintPipBtn() {
  const b = $('#btnPip');
  if (b) b.classList.toggle('on', pipOpen());
}

let faviconEl = null, lastFav = '';
export function paintFavicon(color, count) {
  const sig = color + ':' + count;
  if (sig === lastFav) return;
  lastFav = sig;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = color; g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
  if (count > 0) {
    g.fillStyle = '#08080a'; g.font = 'bold 42px -apple-system, system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(count > 9 ? '9+' : String(count), 32, 35);
  }
  if (!faviconEl) {
    faviconEl = document.querySelector('link[rel="icon"]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' }));
  }
  faviconEl.href = c.toDataURL('image/png');
}
