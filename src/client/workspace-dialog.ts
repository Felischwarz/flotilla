import { el } from './dom.ts';
import { WS_LIST, WS, WS_ERR, wsLabel, ROOT, ALL_FOLDERS, WSINFO, baseName, setWsInfo, setWsList, storeAllFolders } from './workspace.ts';
import type { WsEntry, WsList } from './workspace.ts';
import type { WorkspaceInfo } from './types.ts';
import { short } from './format.ts';
import { updateAmbient } from './sound.ts';
import { renderList } from './list.ts';

/* ------------------------------------------------------- workspace chooser */
/* The chip in the top bar says which folder this window is about. Clicking it
   lists every workspace (open ones marked), opens a new window on another
   folder, renames this one or points it somewhere else. Nothing here deletes:
   "hide" only takes a workspace out of the list and out of "open all". */
const closedWorkspaces = () => (WS_LIST?.workspaces || []).filter((w) => !w.hidden && !w.live && w.name !== WS);
export function paintWsChip() {
  const chip = document.getElementById('wsChip');
  if (!chip) return;
  chip.textContent = '';
  chip.appendChild(el('span', 'wsname', WS_ERR ? `Workspace ${WS_ERR}` : wsLabel()));
  if (ROOT && !WS_ERR) chip.appendChild(el('span', 'wsroot', short(ROOT)));
  if (ALL_FOLDERS && !WS_ERR) chip.appendChild(el('span', 'wsall', 'all folders'));
  const closed = closedWorkspaces().length;
  if (closed) chip.appendChild(el('span', 'wsbadge', String(closed)));
  chip.appendChild(el('span', 'wscaret', '▾'));
  chip.classList.toggle('bad', Boolean(WS_ERR));
  chip.title = WS_ERR
    ? 'The workspace could not be loaded — reload the page. Until then this window saves nothing.'
    : `Workspace "${wsLabel()}" — ${ROOT}\nClick: all workspaces, new window, change folder`
      + (closed ? `\n${closed} workspace${closed > 1 ? 's have' : ' has'} no open window right now` : '');
  paintWsBar();
}
/* "When I open flotilla, my workspaces should come back." A browser only
   lets a page open ONE window per click, and a restored-but-not-yet-loaded tab
   looks exactly like a closed one — so this never opens anything by itself.
   It shows up only in the first window (no other workspace has one open) and
   brings the rest back with one click. */
let WS_BAR_DISMISSED = false;
function paintWsBar() {
  const bar = document.getElementById('wsbar');
  if (!bar) return;
  const closed = closedWorkspaces();
  const othersOpen = (WS_LIST?.workspaces || []).some((w) => w.name !== WS && w.live);
  const show = !WS_BAR_DISMISSED && closed.length && !othersOpen;
  bar.hidden = !show;
  if (!show) return;
  bar.textContent = '';
  bar.appendChild(el('span', null, `${closed.length} workspace${closed.length > 1 ? 's are' : ' is'} not open: `));
  bar.appendChild(el('b', null, closed.map((w) => wsLabel(w, w.name)).join(' · ')));
  const go = el('button', 'btn small primary', closed.length > 1 ? 'Open all' : 'Open');
  const note = el('span', 'wsbarnote');
  go.onclick = () => { const blocked = openWorkspaceWindows(closed); note.textContent = blocked ? blockedText(blocked) : ''; setTimeout(loadWorkspaces, 3000); };
  const x = el('button', 'btn ghost small', '✕');
  x.title = 'Hide for this window';
  x.onclick = () => { WS_BAR_DISMISSED = true; bar.hidden = true; };
  bar.append(go, note, x);
}
const blockedText = (n: number) => `The browser blocked ${n} window${n === 1 ? '' : 's'}. Allow pop-ups for this page (icon at the right end of the address bar), then click again.`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const wsUrl = (name: string) => location.pathname + (name === 'main' ? '' : '?ws=' + encodeURIComponent(name));
/** Opens (or, if the browser still knows the tab by name, focuses) each one.
 *  Returns how many the popup blocker swallowed. */
function openWorkspaceWindows(list: WsEntry[]) {
  let blocked = 0;
  for (const w of list) if (!window.open(wsUrl(w.name), 'flotilla-ws-' + w.name)) blocked++;
  return blocked;
}
export async function loadWorkspaces() {
  try {
    const r = await fetch('/api/workspaces', { cache: 'no-store' });
    if (!r.ok) return;
    const list: WsList = await r.json();
    setWsList(list);
  } catch { return; }
  paintWsChip();
  WS_DIALOG?.paint();
}
interface WsReply { error?: string; name: string; ws: WorkspaceInfo }
async function wsPost(body: Record<string, unknown>): Promise<WsReply> {
  const r = await fetch('/api/workspaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d: WsReply = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
  return d;
}
export function setAllFolders(on: boolean) {
  storeAllFolders(Boolean(on));
  if (WSINFO) WSINFO.allFolders = ALL_FOLDERS;
  WS_DIALOG?.paint();
  paintWsChip(); renderList(); updateAmbient();
  wsPost({ action: 'update', name: WS, allFolders: ALL_FOLDERS }).catch(() => {});
}

let WS_DIALOG: { paint: () => void; close: () => void } | null = null;
export function openWorkspaces({ create = false }: { create?: boolean } = {}) {
  if (WS_DIALOG) { WS_DIALOG.close(); }
  const back = el('div', 'modal');
  const sheet = el('div', 'sheet wssheet');
  back.appendChild(sheet);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); WS_DIALOG = null; };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  back.onclick = (e) => { if (e.target === back) close(); };

  sheet.appendChild(el('h3', null, 'Workspaces'));
  sheet.appendChild(el('p', 'muted', 'Each window is a workspace for one folder: the list shows only its agents, and new agents start there. '
    + 'Everything is stored on the server (~/.flotilla) — closing the tab, clearing the cache or restarting deletes nothing.'));

  const inp = (v = '', ph = '') => { const n = el('input'); n.type = 'text'; n.value = v; n.placeholder = ph; n.autocomplete = 'off'; n.spellcheck = false; return n; };
  const field = (parent: HTMLElement, label: string, node: HTMLInputElement) => { const l = el('label', null, label); l.appendChild(node); parent.appendChild(l); return node; };

  // --- this window
  const mine = el('div', 'wsblock');
  mine.appendChild(el('h4', null, 'This window'));
  const row1 = el('div', 'wsfields');
  const title = field(row1, 'Name', inp(WSINFO?.title || '', baseName(ROOT) || WS));
  const root = field(row1, 'Folder', inp(ROOT, '~/code/…'));
  mine.appendChild(row1);
  const mineFoot = el('div', 'sheetfoot');
  const mineMsg = el('span', 'wsmsg');
  const save = el('button', 'btn small', 'Save');
  save.onclick = async () => {
    mineMsg.textContent = '…';
    try {
      const d = await wsPost({ action: 'update', name: WS, title: title.value, root: root.value });
      setWsInfo(d.ws); renderList(); updateAmbient(); loadWorkspaces();
      root.value = ROOT;
      mineMsg.textContent = 'saved';
    } catch (e) { mineMsg.textContent = errText(e); }
  };
  for (const n of [title, root]) n.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });
  // the way out of the folder filter, for this window only
  const allL = el('label', 'chk'); const allBox = el('input'); allBox.type = 'checkbox';
  allL.append(allBox, document.createTextNode(' Show agents from all folders'));
  allL.title = 'Off: the list shows only agents in this folder. On: all of them, as before workspaces.';
  allBox.onchange = () => setAllFolders(allBox.checked);
  mineFoot.append(allL, mineMsg, save);
  mine.appendChild(mineFoot);
  sheet.appendChild(mine);

  // --- all of them
  const all = el('div', 'wsblock');
  const allHead = el('div', 'wshead');
  allHead.appendChild(el('h4', null, 'All workspaces'));
  allHead.appendChild(el('div', 'spacer'));
  const openAll = el('button', 'btn small', '');
  allHead.appendChild(openAll);
  all.appendChild(allHead);
  const listNode = el('div', 'wslist');
  all.appendChild(listNode);
  const allMsg = el('div', 'wsmsg');
  all.appendChild(allMsg);
  sheet.appendChild(all);
  let showHidden = false;

  // --- a new window
  const newBlock = el('div', 'wsblock');
  newBlock.appendChild(el('h4', null, 'New window on a folder'));
  const row2 = el('div', 'wsfields');
  const nroot = field(row2, 'Folder', inp('', '~/code/my-repo'));
  const dl = el('datalist'); dl.id = 'wsFolders'; nroot.setAttribute('list', dl.id); newBlock.appendChild(dl);
  const ntitle = field(row2, 'Name (optional)', inp('', 'same as the folder'));
  newBlock.appendChild(row2);
  const sugg = el('div', 'wssugg');
  newBlock.appendChild(sugg);
  const newFoot = el('div', 'sheetfoot');
  const newMsg = el('span', 'wsmsg');
  const go = el('button', 'btn primary small', 'Open new window');
  go.onclick = async () => {
    if (!nroot.value.trim()) { newMsg.textContent = 'Enter a folder.'; nroot.focus(); return; }
    /* The window is opened INSIDE the click and pointed at its address once
       the server said yes — after an await the browser may no longer count
       this as your click and block the popup. */
    const win = window.open('about:blank', '_blank');
    newMsg.textContent = '…';
    try {
      const d = await wsPost({ action: 'create', root: nroot.value, title: ntitle.value });
      if (win) win.location.href = wsUrl(d.name);
      else newMsg.textContent = blockedText(1);
      if (win) { newMsg.textContent = ''; nroot.value = ''; ntitle.value = ''; }
      loadWorkspaces();
    } catch (e) {
      try { win?.close(); } catch {}
      newMsg.textContent = errText(e);
    }
  };
  for (const n of [nroot, ntitle]) n.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
  newFoot.append(newMsg, go);
  newBlock.appendChild(newFoot);
  sheet.appendChild(newBlock);

  const foot = el('div', 'sheetfoot');
  const done = el('button', 'btn small', 'Close');
  done.onclick = close;
  foot.appendChild(done);
  sheet.appendChild(foot);

  const paint = () => {
    allBox.checked = ALL_FOLDERS;
    const list = (WS_LIST?.workspaces || []).slice()
      .sort((a, b) => (a.name === WS ? -1 : b.name === WS ? 1 : 0) || (b.usedAt || 0) - (a.usedAt || 0));
    const hidden = list.filter((w) => w.hidden && w.name !== WS && !w.live);
    listNode.textContent = '';
    if (!WS_LIST) listNode.appendChild(el('div', 'wsmsg', 'loading…'));
    for (const w of list) {
      // hidden only means "not in the list while nothing shows it" — an open
      // window on a hidden workspace is still listed
      if (w.hidden && w.name !== WS && !w.live && !showHidden) continue;
      const r = el('div', 'wsrow' + (w.name === WS ? ' me' : '') + (w.hidden ? ' hid' : ''));
      const dot = el('span', 'wsdot' + (w.live || w.name === WS ? ' on' : ''));
      dot.title = w.live || w.name === WS ? 'window open' : 'no window open';
      const txt = el('div', 'wstxt');
      const top = el('div', 'wsrowname', wsLabel(w, w.name));
      if (w.name === WS) top.appendChild(el('span', 'wstag', 'this window'));
      txt.appendChild(top);
      const bits = [short(w.root), `${w.agents} agents`];
      if (w.unread) bits.push(`${w.unread} unread`);
      bits.push(`${w.panes} Pane${w.panes === 1 ? '' : 's'}`);
      txt.appendChild(el('div', 'wsrowsub', bits.join(' · ')));
      r.append(dot, txt);
      if (w.name !== WS) {
        // an open one gets no button: a page cannot bring another tab to the
        // front, it could only open the same desk a second time
        if (!w.live) {
          const o = el('button', 'btn small', 'Open');
          o.onclick = () => { if (!window.open(wsUrl(w.name), 'flotilla-ws-' + w.name)) allMsg.textContent = blockedText(1); setTimeout(loadWorkspaces, 3000); };
          r.appendChild(o);
        } else r.appendChild(el('span', 'wstag', 'open'));
        if (w.name !== 'main') {
          const h = el('button', 'btn ghost small', w.hidden ? 'Show' : 'Hide');
          h.title = w.hidden ? 'Back into the list and into "Open all"' : 'Take it off the list — nothing is deleted, "show hidden" brings it back';
          h.onclick = async () => { try { await wsPost({ action: 'update', name: w.name, hidden: !w.hidden }); } catch (e) { allMsg.textContent = errText(e); } loadWorkspaces(); };
          r.appendChild(h);
        }
      }
      listNode.appendChild(r);
    }
    if (hidden.length) {
      const t = el('div', 'wstoggle', showHidden ? `hide ${hidden.length} hidden` : `show ${hidden.length} hidden`);
      t.onclick = () => { showHidden = !showHidden; paint(); };
      listNode.appendChild(t);
    }
    const closed = closedWorkspaces();
    openAll.hidden = !closed.length;
    openAll.textContent = `Open all (${closed.length})`;
    openAll.onclick = () => { const b = openWorkspaceWindows(closed); allMsg.textContent = b ? blockedText(b) : ''; setTimeout(loadWorkspaces, 3000); };

    // folders agents work in that no workspace is about yet — one click fills the field
    const folders = WS_LIST?.folders || [];
    dl.textContent = '';
    for (const f of folders) dl.appendChild(Object.assign(el('option'), { value: short(f.root) }));
    sugg.textContent = '';
    const open = folders.filter((f) => !f.covered);
    if (open.length) {
      sugg.appendChild(el('span', 'wssugghead', 'Folders with agents but no workspace of their own:'));
      for (const f of open.slice(0, 8)) {
        const c = el('button', 'wschipbtn', `${short(f.root)} · ${f.agents}`);
        c.title = `${f.root} — ${f.agents} agent${f.agents === 1 ? '' : 's'}`;
        c.onclick = () => { nroot.value = short(f.root); nroot.focus(); };
        sugg.appendChild(c);
      }
    }
  };
  WS_DIALOG = { paint, close };
  paint();
  loadWorkspaces();
  document.body.appendChild(back);
  (create ? nroot : done).focus();
}
