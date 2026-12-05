import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CommandResult } from '../../shared/runtime.ts';

export const SHORT_ID = /^[0-9a-f]{6,16}$/i;

export class ClaudeCli {
  private readonly home: string;
  private readonly overrideBin?: string;
  private binPath: string | null = null;

  constructor(home: string, overrideBin?: string) {
    this.home = home;
    this.overrideBin = overrideBin;
  }

  get bin(): string | null {
    return this.binPath;
  }

  async locate(): Promise<string | null> {
    const candidates = [
      this.overrideBin,
      path.join(this.home, '.local/bin/claude'),
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude',
    ].filter((c): c is string => Boolean(c));

    for (const candidate of candidates) {
      try {
        await fsp.access(candidate, fs.constants.X_OK);
        this.binPath = candidate;
        return candidate;
      } catch {}
    }

    this.binPath = await new Promise<string | null>((resolve) => {
      execFile('/bin/sh', ['-lc', 'command -v claude'], (err, out) => {
        resolve(err ? null : String(out).trim() || null);
      });
    });
    return this.binPath;
  }

  run(args: string[], opts: { timeout?: number; cwd?: string } = {}): Promise<CommandResult> {
    const { timeout = 30000, cwd } = opts;
    return new Promise<CommandResult>((resolve) => {
      if (!this.binPath) {
        resolve({ ok: false, stdout: '', stderr: 'claude binary not found', cmd: `claude ${args.join(' ')}` });
        return;
      }
      execFile(this.binPath, args, { timeout, cwd, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || ''),
          stderr: String(stderr || err?.message || ''),
          cmd: `claude ${args.join(' ')}`,
        });
      });
    });
  }
}
