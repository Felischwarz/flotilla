import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './config.ts';
import { draftsCache, draftFlush, DRAFTS_FILE } from './drafts.ts';
import { ui, uiFlush, UI_FILE } from './ui-state.ts';

let restarting = false;
export function restartSelf() {
  if (restarting) return;
  restarting = true;
  const logPath = path.join(ROOT, 'flotilla.log');
  const out = fs.openSync(logPath, 'a');
  const q = (s: string) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  const cmd = `i=0; while kill -0 ${process.pid} 2>/dev/null && [ $i -lt 150 ]; do sleep 0.1; i=$((i+1)); done; ` +
    `echo "  restart     $(date '+%H:%M:%S') (was pid ${process.pid})"; ` +
    `exec ${[process.execPath, ...process.argv.slice(1)].map(q).join(' ')}`;
  const child = spawn('/bin/sh', ['-c', cmd], {
    cwd: process.cwd(), env: process.env, detached: true, stdio: ['ignore', out, out],
  });
  child.unref();
  console.log('  restart     requested from the UI');
  flushStateSync();

  setTimeout(() => process.exit(0), 300);
}

function flushStateSync() {
  const w = (file: string, obj: unknown) => {
    try { const tmp = file + '.exit.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8'); fs.renameSync(tmp, file); } catch {}
  };
  if (ui) { clearTimeout(uiFlush); w(UI_FILE, ui); }
  if (draftsCache) { clearTimeout(draftFlush); w(DRAFTS_FILE, draftsCache); }
}
export function installExitHandlers() {
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { flushStateSync(); process.exit(0); });
}
