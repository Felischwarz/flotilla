import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './config.ts';
import { draftsCache, draftFlush, DRAFTS_FILE } from './drafts.ts';
import { ui, uiFlush, UI_FILE } from './ui-state.ts';

/* The restart button. The successor is a detached shell that outlives us: it
   waits until this pid is gone (so the port is free), capped at 15 s so a
   process stuck in exit can never leave it waiting forever, then execs the
   same node with the same argv, env and log. */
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
  // Give the 200 a moment to leave the socket, then go — without waiting on
  // open WebSockets / PTYs, which would hold the port indefinitely.
  setTimeout(() => process.exit(0), 300);
}

/* UI state and drafts are written 400 ms after the last change. Exiting inside
   that window — the restart button waits 300 ms, a `kill` waits for nothing —
   dropped the last thing you typed or arranged. Written out synchronously on
   every way out we get told about. (Not SIGHUP: `nohup` ignores it on purpose,
   and a handler would undo that the moment the terminal closes.) */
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
