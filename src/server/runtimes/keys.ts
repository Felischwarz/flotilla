import fsp from 'node:fs/promises';
import path from 'node:path';
import { readJson, writeJsonAtomic } from '../infra/store.ts';
import { DEFAULT_RUNTIME, RUNTIMES, settingsFor } from './catalogue.ts';

interface KeyFile {
  apiKey?: string;
  region?: string;
  profilePrefix?: string;
}

export class RuntimeStore {
  readonly dataDir: string;
  readonly runDir: string;
  private readonly runtimeMapFile: string;
  private runtimeMap: Record<string, string> | null = null;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.runDir = path.join(dataDir, 'run');
    this.runtimeMapFile = path.join(dataDir, 'agent-runtimes.json');
  }

  async runtimeKey(id: string): Promise<string> {
    const fromEnv = process.env[`${id.toUpperCase()}_API_KEY`];
    if (fromEnv) return String(fromEnv).trim();
    const cfg = await readJson<KeyFile | null>(path.join(this.dataDir, `${id}.json`), null);
    return String(cfg?.apiKey || '').trim();
  }

  async runtimeKeys(): Promise<Record<string, boolean>> {
    const out: Record<string, boolean> = {};
    for (const r of Object.values(RUNTIMES)) {
      if (r.needsKey) out[r.id] = Boolean(await this.runtimeKey(r.id));
    }
    return out;
  }

  async settingsFileFor(runtimeId: string, opts: { model?: string; effort?: string }): Promise<string | null> {
    const keyFile = path.join(this.dataDir, `${runtimeId}.json`);
    const cfg = await readJson<KeyFile | null>(keyFile, null);
    const settings = settingsFor(runtimeId, {
      apiKey: await this.runtimeKey(runtimeId),
      keyFile,
      model: opts.model,
      effort: opts.effort,
      region: String(cfg?.region || '').trim(),
      profilePrefix: String(cfg?.profilePrefix || '').trim(),
    });
    if (!settings) return null;
    await fsp.mkdir(this.runDir, { recursive: true, mode: 0o700 });
    const file = path.join(this.runDir, `${runtimeId}-${opts.model || 'default'}.settings.json`);
    await fsp.writeFile(file, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fsp.chmod(file, 0o600);
    return file;
  }

  async getRuntimeMap(): Promise<Record<string, string>> {
    if (!this.runtimeMap) this.runtimeMap = await readJson<Record<string, string>>(this.runtimeMapFile, {});
    return this.runtimeMap;
  }

  async noteRuntime(agentId: string | null | undefined, runtimeId: string): Promise<void> {
    if (!agentId || runtimeId === DEFAULT_RUNTIME) return;
    const map = await this.getRuntimeMap();
    map[agentId] = runtimeId;
    await writeJsonAtomic(this.runtimeMapFile, map);
  }
}
