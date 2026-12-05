import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AgentStatus } from '../../shared/agent.ts';
import { readJsonKeep, writeJsonAtomic, writeJsonAtomicSync } from '../infra/store.ts';
import { renameLegacyUiState, type UiState } from './legacy-names.ts';

export type { UiState };

export class UiStateStore {
  readonly file: string;
  private readonly backupDir: string;
  private state: UiState | null = null;
  private loading: Promise<UiState> | null = null;
  private flushTimer: NodeJS.Timeout | undefined;
  private backupTimer: NodeJS.Timeout | undefined;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'ui-state.json');
    this.backupDir = path.join(dataDir, 'backups', 'auto');
  }

  async load(): Promise<UiState> {
    if (this.state) return this.state;
    this.loading ||= (async () => {
      const raw = await readJsonKeep<Record<string, unknown> | null>(this.file, null);
      const u = renameLegacyUiState(raw || {}) as UiState;
      u.unread ||= {};
      u.archived ||= {};
      u.statuses ||= {};
      u.statusAt ||= {};
      u.statusRule ??= 0;
      this.state = u;
      return u;
    })();
    return this.loading;
  }

  async setUnread(key: string, unread: boolean): Promise<void> {
    const u = await this.load();
    if (unread) u.unread[key] = { at: Date.now(), status: u.statuses[key] || null };
    else delete u.unread[key];
    this.scheduleSave();
  }

  async setArchived(key: string, archived: boolean): Promise<void> {
    const u = await this.load();
    if (archived) {
      u.archived[key] = Date.now();
      delete u.unread[key];
    } else {
      delete u.archived[key];
    }
    this.scheduleSave();
  }

  async update(mutator: (u: UiState) => boolean): Promise<UiState> {
    const u = await this.load();
    if (mutator(u)) this.scheduleSave();
    return u;
  }

  scheduleSave(): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      if (this.state) writeJsonAtomic(this.file, this.state).catch(() => {});
    }, 400);
  }

  flushSync(): void {
    if (!this.state) return;
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    writeJsonAtomicSync(this.file, this.state);
  }

  startBackups(): void {
    void this.snapshotBackup();
    this.backupTimer = setInterval(() => {
      void this.snapshotBackup();
    }, 3600e3);
    this.backupTimer.unref();
  }

  stop(): void {
    clearTimeout(this.flushTimer);
    clearInterval(this.backupTimer);
  }

  private async snapshotBackup(): Promise<void> {
    const pad = (x: number) => String(x).padStart(2, '0');
    const d = new Date();
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const tiers: [string, string, number][] = [
      ['hourly', `${day}_${pad(d.getHours())}`, 72],
      ['daily', day, 60],
    ];
    for (const [tier, stamp, keep] of tiers) {
      try {
        const base = path.join(this.backupDir, tier);
        const dir = path.join(base, stamp);
        await fsp.mkdir(dir, { recursive: true });
        await fsp.copyFile(this.file, path.join(dir, path.basename(this.file))).catch(() => {});
        const all = (await fsp.readdir(base)).filter((x) => /^\d{4}-\d\d-\d\d/.test(x)).sort();
        for (const old of all.slice(0, Math.max(0, all.length - keep))) {
          await fsp.rm(path.join(base, old), { recursive: true, force: true });
        }
      } catch {}
    }
  }
}

export function statusRecord(u: UiState, key: string): { status?: AgentStatus; statusAt: number | null; unread: boolean; archived: boolean; archivedAt: number | null } {
  return {
    status: u.statuses[key],
    statusAt: u.statusAt[key] || null,
    unread: Boolean(u.unread[key]),
    archived: Boolean(u.archived[key]),
    archivedAt: u.archived[key] || null,
  };
}
