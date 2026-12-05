import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { UiState } from './types.ts';
import { HOME } from './config.ts';

export const underRoot = (cwd: string | null | undefined, root: string | null | undefined) => !root || !cwd || cwd === root || String(cwd).startsWith(root.endsWith('/') ? root : root + '/');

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
