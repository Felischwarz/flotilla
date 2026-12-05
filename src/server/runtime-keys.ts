import fsp from 'node:fs/promises';
import path from 'node:path';
import { RUNTIMES, settingsFor, DEFAULT_RUNTIME } from './runtimes.ts';
import { DATA_DIR } from './config.ts';
import { readJson, writeJsonAtomic } from './store.ts';

interface KeyFile { apiKey?: string; region?: string; profilePrefix?: string }

// ---------------------------------------------------------------------------
// RUNTIMES — the same binary, a different API.
//
// A runtime override is one env block, handed to `claude --settings <file>`.
// A FILE, not inline JSON: an API key in argv is readable by every process on
// the machine via `ps`, and the daemon replays the argv on `claude respawn`,
// so the path has to keep working long after the dispatch.
// ---------------------------------------------------------------------------
export const RUN_DIR = path.join(DATA_DIR, 'run');
const RUNTIME_MAP_FILE = path.join(DATA_DIR, 'agent-runtimes.json');

/** The one place a key lives. Env wins so a shell can override without editing
 *  a file, which is what you want while you are still testing the key. */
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

/** Deterministic content per (runtime, model) so two dispatches racing on the
 *  same file cannot write different bytes. 0600 because it holds the key. */
export async function settingsFileFor(runtimeId: string, { model, effort }: { model?: string; effort?: string }) {
  const keyFile = path.join(DATA_DIR, `${runtimeId}.json`);
  /* Bedrock also needs a region (and optionally a profile prefix); both live
     next to the key so one file is the whole setup. */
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

/* Which agent ran on what. Without this a weak answer three hours later cannot
   be attributed to a provider, and the whole point of having two is comparing
   them. Keyed by agent id, which is what survives a respawn. */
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
