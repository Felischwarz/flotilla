import path from 'node:path';
import { createApp } from './app.ts';
import { loadConfig } from './infra/config.ts';
import { readJson } from './infra/store.ts';
import { usd } from './runtimes/bedrock-budget.ts';
import { bedrockPrefixFor, runtimeCatalogue, RUNTIMES } from './runtimes/catalogue.ts';

const config = loadConfig();
const app = createApp(config);

function printBanner(): void {
  console.log('');
  console.log('  flotilla');
  console.log('  ────────────────────────────────────────────');
  console.log(`  UI          http://${config.host}:${config.port}`);
  console.log(`  claude      ${app.claude.bin || 'NOT FOUND — actions disabled'}`);
  console.log(`  reads       ${config.jobsDir}`);
  console.log(`              ${config.projectsDir}`);
  console.log(`  writes      ${config.dataDir}  (read/archive state, runtime settings)`);
  console.log('              never ~/.claude — actions run as `claude …`');
  console.log('');
}

async function printRuntimeBanner(): Promise<void> {
  for (const r of runtimeCatalogue(await app.runtimes.runtimeKeys())) {
    let where = '';
    if (r.id === 'bedrock' && r.ready) {
      const cfg = await readJson<{ region?: string; profilePrefix?: string } | null>(
        path.join(config.dataDir, 'bedrock.json'),
        null,
      );
      const region = String(cfg?.region || '').trim() || RUNTIMES.bedrock.defaultRegion || 'us-east-1';
      where = ` (${region}, ${String(cfg?.profilePrefix || '').trim() || bedrockPrefixFor(region)}.anthropic.*)`;
    }
    console.log(`  runtime     ${r.label.padEnd(10)} ${r.ready ? 'ready' + where : r.reason}`);
  }
  const b = await app.budget.refresh().catch(() => null);
  if (b && b.limitUsd > 0) {
    console.log(
      `  budget      Claude · AWS ${usd(b.spentUsd)} / ${usd(b.limitUsd)} (${b.pct.toFixed(1)} %)${b.exhausted ? ' — EXHAUSTED' : ''}`,
    );
  }
  console.log('');
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    app.stopBackground();
    process.exit(0);
  });
}

app.startBackground();
void printRuntimeBanner();
app.claude.locate().then(() => {
  app.server.listen(config.port, config.host, printBanner);
});
