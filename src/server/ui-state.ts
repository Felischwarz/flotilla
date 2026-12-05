import fsp from 'node:fs/promises';
import path from 'node:path';
import type { UiState } from './types.ts';
import { renameLegacyUiState } from './legacy-names.ts';
import { DATA_DIR } from './config.ts';
import { DRAFTS_FILE } from './drafts.ts';
import { readJsonKeep, writeJsonAtomic } from './store.ts';
import { migrateWorkspaces, defaultRoot } from './workspaces.ts';

export const UI_FILE = path.join(DATA_DIR, 'ui-state.json');
const AUTO_STOP_DEFAULT_MIN = 60;

export let ui: UiState | null = null, uiLoading: Promise<UiState> | null = null;
export async function getUi() {
  if (ui) return ui;
  uiLoading ||= (async () => {
    const u = renameLegacyUiState(await readJsonKeep<Record<string, unknown> | null>(UI_FILE, null) || {}) as UiState;
    u.unread ||= {};
    u.archived ||= {};
    u.pinned ||= {};
    u.statuses ||= {};
    u.statusAt ||= {};
    u.prefs ||= {};
    u.workspaces ||= {};
    u.wsInfo ||= {};
    u.statusRule ??= 0;
    u.autoStopped ||= {};

    u.autoStop ||= { min: AUTO_STOP_DEFAULT_MIN, waiting: true };
    ui = u;
    if (migrateWorkspaces(u)) saveUi();
    return u;
  })();
  return uiLoading;
}

export function ensureWs(u: UiState, name: string) {
  if (!u.wsInfo[name]) {
    u.wsInfo[name] = { root: u.wsInfo.main?.root || defaultRoot(u), title: '', createdAt: Date.now(), usedAt: Date.now() };
    saveUi();
  }
  return u.wsInfo[name];
}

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
