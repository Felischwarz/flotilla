import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './config.js';

export async function ensureDataDir() { try { await fsp.mkdir(DATA_DIR, { recursive: true }); } catch {} }

export async function readJson(file, fallback) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
}
/** Write via temp + rename so a crash mid-write cannot truncate the drafts. */
export async function writeJsonAtomic(file, obj) {
  await ensureDataDir();
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(obj), 'utf8');
  await fsp.rename(tmp, file);
}

/* A state file that exists but does not parse is NOT an empty state. Reading
   it as `{}` and saving 400 ms later would overwrite the only copy of every
   workspace, draft and unread mark with nothing. The unreadable bytes are
   kept beside it first, so there is always something to recover from. */
export async function readJsonKeep(file, fallback) {
  let raw;
  try { raw = await fsp.readFile(file, 'utf8'); } catch { return fallback; }   // missing: a fresh install
  try { return JSON.parse(raw); } catch {
    const keep = `${file}.unreadable-${Date.now()}`;
    await fsp.writeFile(keep, raw).catch(() => {});
    console.log(`  WARNING     ${path.basename(file)} unreadable — kept as ${path.basename(keep)}`);
    return fallback;
  }
}
