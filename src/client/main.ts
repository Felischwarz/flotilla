import type { Layout, Meta, Prefs, WorkspaceInfo } from './types.ts';
import { $, monitorIcon, bellIcon, phoneIcon } from './dom.ts';
import { WS, setWsInfo, inWorkspace, setWsErr } from './workspace.ts';
import { savePrefs } from './prefs.ts';
import { keyOf } from './format.ts';
import { updateAmbient, beep, AC, setAc } from './sound.ts';
import type { WebkitWindow } from './sound.ts';
import { pipOpen, PIP, openPip } from './pip.ts';
import { renderList, LIST_DEFERRED, setHoverRow } from './list.ts';
import { LAYOUT, sanitizeLayout, paneKeys, setLayout, setLayoutReady } from './layout.ts';
import { newComposePane } from './compose.ts';
import { renderPanes } from './panes.ts';
import { jumpPrompt } from './transcript.ts';
import { loadDrafts, exportInputs } from './drafts.ts';
import { refresh } from './actions.ts';
import { loadUsage } from './usage.ts';
import { loadMemory, toggleMemPanel } from './memory.ts';
import { loadContext } from './context.ts';
import { connectSSE } from './live.ts';
import { openPush } from './push.ts';
import { paintWsChip, openWorkspaces, loadWorkspaces } from './workspace-dialog.ts';
import { PREFS, ARCHIVE_VIEW, AGENTS, SOUND, PD, FOCUSED, setPrefs, setMeta, setArchiveView, setSound } from './state.ts';

interface UiStateReply {
  prefs?: Partial<Prefs>;
  workspaces?: Record<string, Layout | null>;
  ws?: WorkspaceInfo | null;
  wsInfo?: Record<string, WorkspaceInfo | null>;
}

async function boot() {
  await loadDrafts();
  // a named window can be found again: "open" in the workspace list focuses
  // this tab instead of opening the same desk twice
  try { window.name = 'flotilla-ws-' + WS; } catch {}
  /* The desk is the one thing a failed request must not cost. A server in the
     middle of a restart answers nothing for a second or two, so this asks
     again instead of starting on an empty desk; if it never answers, the page
     says so and saves nothing (LAYOUT_READY stays false). */
  let saved: Layout | null = null, loaded = false;
  for (let i = 0; i < 8 && !loaded; i++) {
    try {
      const r = await fetch('/api/ui-state?ws=' + encodeURIComponent(WS), { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const s: UiStateReply = await r.json();
      setPrefs({ ...PREFS, ...(s.prefs || {}) });
      PREFS.collapsed ||= {};
      saved = s.workspaces?.[WS] || null;
      setWsInfo(s.ws || s.wsInfo?.[WS] || null);
      loaded = true;
    } catch { await new Promise((r) => setTimeout(r, 750 * (i + 1))); }
  }
  const meta: Meta = await (await fetch('/api/meta')).json();
  setMeta(meta);
  await refresh();

  // Restore the desk. Agents that no longer exist are dropped rather than
  // rendered as ghosts, and empty columns collapse with them.
  if (saved?.cols?.length) {
    setLayout(sanitizeLayout(saved));
    if (LAYOUT.cols.length) renderPanes();
  }
  setLayoutReady(loaded);
  if (!loaded) { setWsErr('not loaded'); paintWsChip(); }
  $('#wsChip').onclick = () => openWorkspaces();
  loadWorkspaces();
  // once more after the other restored tabs had time to connect, so the
  // "not open" bar does not count a tab that was merely still loading
  setTimeout(loadWorkspaces, 4000);
  setInterval(loadWorkspaces, 30000);

  connectSSE();
  $('#btnNew').onclick = newComposePane;
  loadUsage();
  loadContext();
  loadMemory(false);
  if (location.hash === '#memory') toggleMemPanel();   // deep link, like #context

  $<HTMLSelectElement>('#sortBy').value = PREFS.sort;
  $<HTMLSelectElement>('#groupBy').value = PREFS.group;
  $<HTMLSelectElement>('#sortBy').onchange = (e) => { PREFS.sort = (e.target as HTMLSelectElement).value; savePrefs(); renderList(); };
  $<HTMLSelectElement>('#groupBy').onchange = (e) => { PREFS.group = (e.target as HTMLSelectElement).value; savePrefs(); renderList(); };
  // A new window is a new workspace, and a workspace is a FOLDER — so this asks
  // for one (like VS Code's "New Window" → "Open Folder") instead of cloning
  // this desk under a numbered name.
  $('#btnWindow').onclick = () => openWorkspaces({ create: true });
  $('#btnExport').onclick = exportInputs;
  const pipBtn = $('#btnPip');
  if ('documentPictureInPicture' in window) {
    pipBtn.appendChild(monitorIcon());
    pipBtn.onclick = () => (pipOpen() ? PIP!.win.close() : openPip());
  } else {
    // Only Chromium can float a window over other apps. Offering a button that
    // cannot work is worse than not offering it.
    pipBtn.remove();
  }
  $('#btnArchiveView').onclick = () => { setArchiveView(!ARCHIVE_VIEW); renderList(); };
  /* Restart: ask the server to replace itself, then poll until a DIFFERENT
     pid answers and reload. Attached terminals drop — the agents keep running. */
  $('#btnRestart').onclick = async () => {
    const btn = $<HTMLButtonElement>('#btnRestart');
    if (btn.disabled) return;
    if (!confirm('Restart flotilla? Open terminals are disconnected; the agents keep running.')) return;
    btn.disabled = true; btn.textContent = '…';
    let old: number | null = null;
    try { const reply: { pid: number } = await (await fetch('/api/restart', { method: 'POST' })).json(); old = reply.pid; } catch {}
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        const r = await fetch('/api/restart-probe', { cache: 'no-store' });
        if (r.ok) { const probe: { pid: number } = await r.json(); if (probe.pid !== old) return location.reload(); }
      } catch {}
    }
    btn.disabled = false; btn.textContent = '⟳';
    alert('The restart did not answer within 30 s — see flotilla.log.');
  };
  // "everything" = everything in THIS window's folder; another workspace's
  // unread marks are not this button's to clear
  $('#btnReadAll').onclick = async () => {
    const mine = AGENTS.filter((a) => a.unread && inWorkspace(a));
    for (const a of mine) a.unread = false;
    await fetch('/api/read-all', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keys: mine.map(keyOf) }) }).catch(() => {});
    renderList(); updateAmbient();
  };

  /* One rebuild per burst of typing, not one per letter. 60ms is below the
     threshold where a list feels like it is lagging behind the caret, and it
     collapses a fast typist's ten keystrokes into one pass. */
  let searchT: ReturnType<typeof setTimeout> | undefined;
  $('#search').oninput = () => { clearTimeout(searchT); searchT = setTimeout(renderList, 60); };
  $('#showDone').onchange = renderList;
  /* The pointer's position in the list, kept as a node. A repaint held back
     because you were pointing at that row runs the moment you are not —
     without it the row would wait for the next payload, up to 1.5s of showing
     what it showed before you left. */
  $('#list').addEventListener('pointerover', (e) => { setHoverRow((e.target as HTMLElement).closest?.('.row-agent') || null); });
  $('#list').addEventListener('pointerleave', () => { setHoverRow(null); if (LIST_DEFERRED) renderList(); });
  $('#showInteractive').onchange = renderList;
  /* The switch turns the TOP GROUP off, never a row: unchecked, the pinned
     chats sort in with everything else and keep their mark. */
  $<HTMLInputElement>('#pinsTop').checked = PREFS.pinsTop !== false;
  $<HTMLInputElement>('#pinsTop').onchange = (e) => { PREFS.pinsTop = (e.target as HTMLInputElement).checked; savePrefs(); renderList(); };
  $('#cmdlogClose').onclick = () => ($('#cmdlog').hidden = true);

  const snd = $('#btnSound');
  const paint = () => { snd.replaceChildren(bellIcon(SOUND)); snd.title = SOUND ? 'Sound on' : 'Sound off'; };
  snd.onclick = () => { setSound(!SOUND); localStorage.setItem('fleet.sound', SOUND ? 'on' : 'off'); paint(); if (SOUND) beep('done'); };
  paint();

  $('#btnPush').appendChild(phoneIcon());
  $('#btnPush').onclick = openPush;

  window.addEventListener('resize', () => { for (const k of paneKeys()) { try { PD.get(k)?.fit?.fit(); } catch {} } });
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); $('#search').focus(); }
    /* Escape used to close the last pane. It is a reflex key — you press it to
       dismiss a menu, leave a field, cancel a thought — and it was wired to
       destroy a whole view, undiscoverably. Nothing here closes panes. */
    // ⌥↑ / ⌥↓ jump through your prompts in the pane your cursor is in. NOT
    // inside the draft box: macOS binds ⌥↑/⌥↓ to paragraph moves there, and
    // silently stealing a text-editing key costs more than it saves. The two
    // buttons in the tab row work from anywhere.
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const tag = document.activeElement?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      const k = (FOCUSED && PD.has(FOCUSED)) ? FOCUSED : paneKeys().find((x) => PD.get(x)?.body);
      if (!k) return;
      e.preventDefault();
      jumpPrompt(k, e.key === 'ArrowUp' ? -1 : 1);
    }
  });
  window.addEventListener('pointerdown', () => { try { setAc(AC || new (window.AudioContext || (window as WebkitWindow).webkitAudioContext)()); AC?.resume(); } catch {} }, { once: true });
}

boot();
