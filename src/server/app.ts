import http from 'node:http';
import { ActivityEnricher } from './agents/activity.ts';
import { AgentDiscovery } from './agents/discovery.ts';
import { AgentFeed } from './agents/feed.ts';
import { AgentService } from './agents/service.ts';
import { StatusTracker } from './agents/tracker.ts';
import { ClaudeCli } from './infra/claude.ts';
import type { ServerConfig } from './infra/config.ts';
import { createRequestHandler, type RouteTable } from './infra/router.ts';
import { createAgentRoutes } from './routes/agents.ts';
import { createMetaRoutes } from './routes/meta.ts';
import { createTranscriptRoutes } from './routes/transcript.ts';
import { BedrockBudgetTracker } from './runtimes/bedrock-budget.ts';
import { RuntimeStore } from './runtimes/keys.ts';
import { UiStateStore } from './state/ui-state.ts';
import { attachPtyServer } from './terminal/pty-ws.ts';
import { TranscriptFiles } from './transcript/files.ts';

export function createApp(config: ServerConfig) {
  const claude = new ClaudeCli(config.home, config.claudeBinEnv);
  const uiState = new UiStateStore(config.dataDir);
  const transcripts = new TranscriptFiles(config.projectsDir);
  const runtimes = new RuntimeStore(config.dataDir);
  const discovery = new AgentDiscovery(config.jobsDir, claude);
  const activity = new ActivityEnricher(transcripts);
  const tracker = new StatusTracker(uiState);
  const agents = new AgentService({ discovery, activity, tracker, runtimes });
  const feed = new AgentFeed(agents);
  const budget = new BedrockBudgetTracker({
    dataDir: config.dataDir,
    runtimes,
    agents,
    transcripts,
    claude,
  });

  const routes: RouteTable = {
    ...createAgentRoutes({ home: config.home, claude, agents, feed, uiState, runtimes, budget }),
    ...createTranscriptRoutes(transcripts),
    ...createMetaRoutes({ config, claude, agents, runtimes, budget }),
  };

  const server = http.createServer(
    createRequestHandler({
      host: config.host,
      port: config.port,
      publicDir: config.publicDir,
      routes,
    }),
  );

  const wss = attachPtyServer(server, {
    host: config.host,
    port: config.port,
    home: config.home,
    claude,
  });

  return {
    server,
    wss,
    claude,
    uiState,
    agents,
    feed,
    runtimes,
    budget,
    startBackground(): void {
      uiState.startBackups();
      feed.start();
      budget.start();
    },
    stopBackground(): void {
      feed.stop();
      budget.stop();
      uiState.stop();
      uiState.flushSync();
    },
  };
}
