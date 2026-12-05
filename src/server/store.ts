import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './config.ts';

export async function ensureDataDir() { try { await fsp.mkdir(DATA_DIR, { recursive: true }); } catch {} }

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
}

export async function writeJsonAtomic(file: string, obj: unknown) {
  await ensureDataDir();
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(obj), 'utf8');
  await fsp.rename(tmp, file);
}

export async function readJsonKeep<T>(file: string, fallback: T): Promise<T> {
  let raw;
  try { raw = await fsp.readFile(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(raw); } catch {
    const keep = `${file}.unreadable-${Date.now()}`;
    await fsp.writeFile(keep, raw).catch(() => {});
    console.log(`  WARNING     ${path.basename(file)} unreadable — kept as ${path.basename(keep)}`);
    return fallback;
  }
}
