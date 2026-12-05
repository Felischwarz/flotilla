import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { UiState } from './types.ts';
import { HOME } from './config.ts';

// ---------------------------------------------------------------------------
// WORKSPACES — one window, one folder.
//
// A workspace is a desk (`ui.workspaces[name]`, the pane layout, unchanged
// since before this existed) plus the folder it is ABOUT (`ui.wsInfo[name]`).
// The folder decides three things in that window: which agents the list shows,
// where a new agent starts, and which ones "mark all read" touches. Everything
// else — drafts, unread, pins, archive — belongs to the AGENT, and an agent
// belongs to exactly one folder, so it needs no second copy per workspace.
//
// Nothing here ever deletes a workspace. "Hide" takes it out of the list and
// out of "open all"; the desk and its folder stay in the file.
// ---------------------------------------------------------------------------
export const underRoot = (cwd: string | null | undefined, root: string | null | undefined) => !root || !cwd || cwd === root || String(cwd).startsWith(root.endsWith('/') ? root : root + '/');

/** Where a workspace points when nobody said: FLOTILLA_DEFAULT_ROOT, else the
 *  folder the existing desks have been composing new agents in all along. */
export function defaultRoot(u: UiState) {
  if (process.env.FLOTILLA_DEFAULT_ROOT) return path.resolve(process.env.FLOTILLA_DEFAULT_ROOT);
  if (u.wsInfo?.main?.root) return u.wsInfo.main.root;
  const n = new Map();
  for (const lay of Object.values(u.workspaces || {}))
    for (const c of lay?.cols || []) for (const p of c.panes || [])
      if (p.compose?.cwd) n.set(p.compose.cwd, (n.get(p.compose.cwd) || 0) + 1);
  let best = '', bestN = 0;
  for (const [k, v] of n) if (v > bestN) { best = k; bestN = v; }
  return best || HOME;
}
/** Every desk that exists gets a folder, once. Returns whether it wrote.
 *  The desks from before workspaces were numbered extra windows of the SAME
 *  folder (e.g. "w2" or "w3"). They are kept
 *  whole but start hidden: listed under "hidden", never offered by "open all",
 *  back with one click — "main" is the desk this all grew out of. */
export function migrateWorkspaces(u: UiState) {
  let changed = false;
  const root = defaultRoot(u);
  const first = !Object.keys(u.wsInfo).length;
  for (const name of new Set(['main', ...Object.keys(u.workspaces)])) {
    if (u.wsInfo[name]) continue;
    u.wsInfo[name] = { root, title: '', createdAt: Date.now(), usedAt: 0, ...(first && name !== 'main' ? { hidden: true } : {}) };
    changed = true;
  }
  return changed;
}
export function newWsName(u: UiState, root: string) {
  const base = (path.basename(root) || 'ws').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'ws';
  let name = base, n = 2;
  while (name === 'main' || u.wsInfo[name] || u.workspaces[name]) name = `${base}-${n++}`;
  return name;
}
export async function checkRoot(raw: unknown): Promise<{ root: string; error?: undefined } | { error: string; root?: undefined }> {
  let r = String(raw || '').trim();
  if (!r) return { error: 'No folder given.' };
  if (r === '~' || r.startsWith('~/')) r = path.join(HOME, r.slice(1));
  if (!path.isAbsolute(r)) return { error: 'Please give an absolute path (/… or ~/…).' };
  r = path.resolve(r);
  try { if (!(await fsp.stat(r)).isDirectory()) return { error: 'Not a folder: ' + r }; }
  catch { return { error: 'No such folder: ' + r }; }
  return { root: r };
}
/* "Which repo is this agent in" — the innermost folder with a `.git`, else the
   folder itself. Only used to SUGGEST folders for a new workspace. */
const repoRootCache = new Map<string, string>();
export function repoRootOf(dir: string): string {
  if (repoRootCache.has(dir)) return repoRootCache.get(dir)!;
  let found = dir;
  for (let d = dir, i = 0; d && d !== path.dirname(d) && i < 40; d = path.dirname(d), i++) {
    if (fs.existsSync(path.join(d, '.git'))) { found = d; break; }
  }
  repoRootCache.set(dir, found);
  return found;
}
