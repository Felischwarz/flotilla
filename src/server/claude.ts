import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { HOME } from './config.ts';
import type { CommandResult } from '../shared/types.ts';

// ---------------------------------------------------------------------------
// Locate the real `claude` binary once, so every action runs the same one the
// user runs. Guessing a path here would be the first way to drift.
// ---------------------------------------------------------------------------
export let CLAUDE_BIN: string | null = null;
async function resolveClaude(): Promise<string | null> {
  const candidates = [
    process.env.CLAUDE_BIN,
    path.join(HOME, '.local/bin/claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    try { await fsp.access(c, fs.constants.X_OK); return c; } catch {}
  }
  return await new Promise<string | null>((res) => {
    execFile('/bin/sh', ['-lc', 'command -v claude'], (err, out) => {
      res(err ? null : String(out).trim() || null);
    });
  });
}

/** Called once at boot; every action after that runs this binary. */
export async function locateClaude() {
  CLAUDE_BIN = await resolveClaude();
  return CLAUDE_BIN;
}

export function runClaude(args: string[], { timeout = 30000, cwd }: { timeout?: number; cwd?: string } = {}) {
  return new Promise<CommandResult>((resolve) => {
    if (!CLAUDE_BIN) return resolve({ ok: false, stdout: '', stderr: 'claude binary not found', cmd: `claude ${args.join(' ')}` });
    execFile(CLAUDE_BIN, args, { timeout, cwd, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || ''),
        stderr: String(stderr || err?.message || ''),
        cmd: `claude ${args.join(' ')}`,
      });
    });
  });
}

export const SHORT_ID = /^[0-9a-f]{6,16}$/i;
