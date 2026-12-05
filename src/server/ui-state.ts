import fsp from 'node:fs/promises';
import path from 'node:path';
import type { UiState } from './types.ts';
import { DATA_DIR } from './config.ts';
import { DRAFTS_FILE } from './drafts.ts';
import { readJsonKeep, writeJsonAtomic } from './store.ts';
import { migrateWorkspaces, defaultRoot } from './workspaces.ts';

// ---------------------------------------------------------------------------
// Read / archive state. Deliberately tracked HERE and not in the browser: an
// agent that finishes while the dashboard is closed must still be unread when
// you next open it, exactly like mail. The browser cannot observe that.
// ---------------------------------------------------------------------------
export const UI_FILE = path.join(DATA_DIR, 'ui-state.json');
const AUTO_STOP_DEFAULT_MIN = 60;

/* The promise is cached, not the object: two requests arriving before the
   first read finished used to read the file twice and each install its own
   object — whatever the first one changed in between was silently dropped. */
export let ui: UiState | null = null, uiLoading: Promise<UiState> | null = null;
export async function getUi() {
  if (ui) return ui;
  uiLoading ||= (async () => {
    const u = (await readJsonKeep<Partial<UiState> | null>(UI_FILE, null) || {}) as UiState;
    u.unread ||= {};     // key -> {at, lane}
    u.archived ||= {};   // key -> at
    u.pinned ||= {};     // key -> at   ("keep this one in sight", see /api/pin)
    u.lanes ||= {};      // key -> last seen lane
    u.laneAt ||= {};     // key -> when that lane was entered (the "finished at" clock)
    u.prefs ||= {};
    u.workspaces ||= {}; // name -> { cols:[{w,panes:[{key,h}]}] }   (the desk of one window)
    u.wsInfo ||= {};     // name -> { root, title, createdAt, usedAt, hidden, allFolders }   (see WORKSPACES)
    u.laneRule ??= 0;    // which version of the lane rule wrote ui.lanes (see LANE_RULE)
    u.autoStopped ||= {}; // key -> {at, lane, bytes}   (see AUTO-STOP)
    /* Beside prefs, not in them: the browser posts its WHOLE prefs object on
       every change, so a window opened before you moved the auto-stop setting
       would quietly write the old value back the next time you sorted a list. */
    u.autoStop ||= { min: AUTO_STOP_DEFAULT_MIN, waiting: true };
    ui = u;
    if (migrateWorkspaces(u)) saveUi();
    return u;
  })();
  return uiLoading;
}
/** A URL can name a workspace that was never created (an old `?ws=w7` tab).
 *  It gets the main folder rather than an error — the tab is already open. */
export function ensureWs(u: UiState, name: string) {
  if (!u.wsInfo[name]) {
    u.wsInfo[name] = { root: u.wsInfo.main?.root || defaultRoot(u), title: '', createdAt: Date.now(), usedAt: Date.now() };
    saveUi();
  }
  return u.wsInfo[name];
}

// ---------------------------------------------------------------------------
// SNAPSHOTS. Atomic writes protect against a crash mid-write; they do not
// protect against a bug that writes the wrong thing. So the two files that
// hold everything you typed and arranged are copied aside every hour (kept
// 3 days) and every day (kept 60 days). ~300 KB a copy.
// ---------------------------------------------------------------------------
const SNAP_DIR = path.join(DATA_DIR, 'backups', 'auto');
async function snapshotState() {
  const pad = (x: number) => String(x).padStart(2, '0');
  const d = new Date();
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  for (const [tier, stamp, keep] of [['hourly', `${day}_${pad(d.getHours())}`, 72], ['daily', day, 60]] as [string, string, number][]) {
    try {
      const base = path.join(SNAP_DIR, tier), dir = path.join(base, stamp);
      await fsp.mkdir(dir, { recursive: true });
      for (const f of [UI_FILE, DRAFTS_FILE]) await fsp.copyFile(f, path.join(dir, path.basename(f))).catch(() => {});
      const all = (await fsp.readdir(base)).filter((x) => /^\d{4}-\d\d-\d\d/.test(x)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - keep))) await fsp.rm(path.join(base, old), { recursive: true, force: true });
    } catch {}
  }
}
export function startStateBackups() {
  snapshotState();
  setInterval(snapshotState, 3600e3).unref();
}
export let uiFlush: NodeJS.Timeout | undefined;
export function saveUi() {
  clearTimeout(uiFlush);
  uiFlush = setTimeout(() => writeJsonAtomic(UI_FILE, ui).catch(() => {}), 400);
}
