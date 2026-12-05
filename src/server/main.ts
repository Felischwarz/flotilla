/**
 * flotilla — a read-only web dashboard for Claude Code agents.
 *
 * THE ONE ARCHITECTURAL RULE, and the reason this thing cannot drift out of
 * sync with Claude Code:
 *
 *   READING  happens exclusively from files Claude Code itself writes
 *            (~/.claude/jobs/<id>/state.json, ~/.claude/projects/**\/<uuid>.jsonl)
 *            and from `claude agents --json`, its own scripting interface.
 *
 *   WRITING  never touches ~/.claude. Every mutation is one spawn() of the real
 *            `claude` binary with an argv ARRAY — the exact command you would
 *            type yourself. No shell string is ever built, so a prompt can never
 *            become a command. The UI shows you the command it ran.
 *
 *   REPLYING is a real PTY running real `claude attach <id>`. A human types into
 *            it. Nothing is injected programmatically, nothing is screen-scraped.
 *
 * There is no database, no cache of truth, no second model of what an agent is.
 * If this dashboard and Claude Code ever disagree, Claude Code is right and this
 * process has a bug in its *display* — it cannot have caused the disagreement.
 */
import http from 'node:http';
import path from 'node:path';
import { startPush } from './push.ts';
import { runtimeCatalogue, RUNTIMES, bedrockPrefixFor } from './runtimes.ts';
import { HOST, PORT, JOBS_DIR, PROJECTS_DIR, DATA_DIR } from './config.ts';
import { CLAUDE_BIN, locateClaude } from './claude.ts';
import { readJson } from './store.ts';
import { runtimeKeys } from './runtime-keys.ts';
import { refreshBedrockBudget, startBudgetWatch, usd } from './bedrock-budget.ts';
import { startAutoStop } from './auto-stop.ts';
import { startStateBackups } from './ui-state.ts';
import { startFeed } from './feed.ts';
import { installExitHandlers } from './lifecycle.ts';
import { handleRequest } from './router.ts';
import { attachPty, routeReply } from './pty.ts';

// ---------------------------------------------------------------------------
const banner = () => {
  console.log('');
  console.log('  flotilla');
  console.log('  ────────────────────────────────────────────');
  console.log(`  UI          http://${HOST}:${PORT}`);
  console.log(`  claude      ${CLAUDE_BIN || 'NOT FOUND — actions disabled'}`);
  console.log(`  reads       ${JOBS_DIR}`);
  console.log(`              ${PROJECTS_DIR}`);
  console.log(`  writes      ${DATA_DIR}  (drafts, usage index, read/archive state)`);
  console.log('              never ~/.claude — actions run as `claude …`');
  console.log('');
};

/* Printed after the key check so the answer to "why is DeepSeek greyed out"
   is on screen before you go looking for it in the UI. */
async function runtimeBanner() {
  for (const r of runtimeCatalogue(await runtimeKeys())) {
    let where = '';
    if (r.id === 'bedrock' && r.ready) {
      /* Which region and profile family the credits are spent in — the one
         thing a wrong bedrock.json gets silently wrong. */
      const cfg = await readJson<{ region?: string; profilePrefix?: string } | null>(path.join(DATA_DIR, 'bedrock.json'), null);
      const region = String(cfg?.region || '').trim() || RUNTIMES.bedrock.defaultRegion;
      where = ` (${region}, ${String(cfg?.profilePrefix || '').trim() || bedrockPrefixFor(region)}.anthropic.*)`;
    }
    console.log(`  runtime     ${r.label.padEnd(10)} ${r.ready ? 'ready' + where : r.reason}`);
  }
  const b = await refreshBedrockBudget().catch(() => null);
  if (b && b.limitUsd > 0) console.log(`  budget      Claude · AWS ${usd(b.spentUsd)} / ${usd(b.limitUsd)} (${b.pct.toFixed(1)} %)${b.exhausted ? ' — EXHAUSTED' : ''}`);
  console.log('');
}

const server = http.createServer(handleRequest);
attachPty(server);
installExitHandlers();
startStateBackups();
startFeed();
startAutoStop();
startBudgetWatch();

runtimeBanner();
/* Outbound only: this opens connections TO ntfy, it never opens a port. The
   server keeps binding 127.0.0.1 — the phone reaches your agents without
   anything on this machine becoming reachable from the internet. */
startPush(DATA_DIR, routeReply);
locateClaude().then(() => server.listen(PORT, HOST, banner));
