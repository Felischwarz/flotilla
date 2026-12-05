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

async function runtimeBanner() {
  for (const r of runtimeCatalogue(await runtimeKeys())) {
    let where = '';
    if (r.id === 'bedrock' && r.ready) {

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

startPush(DATA_DIR, routeReply);
locateClaude().then(() => server.listen(PORT, HOST, banner));
