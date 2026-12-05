import fsp from 'node:fs/promises';
import path from 'node:path';
import { RUNTIMES, settingsFor, DEFAULT_RUNTIME } from './runtimes.ts';
import { DATA_DIR } from './config.ts';
import { readJson, writeJsonAtomic } from './store.ts';

interface KeyFile { apiKey?: string; region?: string; profilePrefix?: string }

export const RUN_DIR = path.join(DATA_DIR, 'run');
const RUNTIME_MAP_FILE = path.join(DATA_DIR, 'agent-runtimes.json');

export async function runtimeKey(id: string) {
  const fromEnv = process.env[`${id.toUpperCase()}_API_KEY`];
  if (fromEnv) return String(fromEnv).trim();
  const cfg = await readJson<KeyFile | null>(path.join(DATA_DIR, `${id}.json`), null);
  return String(cfg?.apiKey || '').trim();
}

export async function runtimeKeys() {
  const out: Record<string, boolean> = {};
  for (const r of Object.values(RUNTIMES)) if (r.needsKey) out[r.id] = Boolean(await runtimeKey(r.id));
  return out;
}

export async function settingsFileFor(runtimeId: string, { model, effort }: { model?: string; effort?: string }) {
  const keyFile = path.join(DATA_DIR, `${runtimeId}.json`);

  const cfg = await readJson<KeyFile | null>(keyFile, null);
  const settings = settingsFor(runtimeId, {
    apiKey: await runtimeKey(runtimeId),
    keyFile,
    model,
    effort,
    region: String(cfg?.region || '').trim(),
    profilePrefix: String(cfg?.profilePrefix || '').trim(),
  });
  if (!settings) return null;
  await fsp.mkdir(RUN_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(RUN_DIR, `${runtimeId}-${model || 'default'}.settings.json`);
  await fsp.writeFile(file, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fsp.chmod(file, 0o600);
  return file;
}

let runtimeMap: Record<string, string> | null = null;
export async function getRuntimeMap() {
  if (!runtimeMap) runtimeMap = await readJson<Record<string, string>>(RUNTIME_MAP_FILE, {});
  return runtimeMap;
}
export async function noteRuntime(agentId: string | null | undefined, runtimeId: string) {
  if (!agentId || runtimeId === DEFAULT_RUNTIME) return;
  const map = await getRuntimeMap();
  map[agentId] = runtimeId;
  await writeJsonAtomic(RUNTIME_MAP_FILE, map);
}
