import type { AgentService } from '../agents/service.ts';
import type { ClaudeCli } from '../infra/claude.ts';
import type { ServerConfig } from '../infra/config.ts';
import { sendJSON } from '../infra/http.ts';
import type { RouteTable } from '../infra/router.ts';
import type { BedrockBudgetTracker } from '../runtimes/bedrock-budget.ts';
import { DEFAULT_EFFORT, DEFAULT_RUNTIME, runtimeCatalogue } from '../runtimes/catalogue.ts';
import type { RuntimeStore } from '../runtimes/keys.ts';

export function createMetaRoutes(deps: {
  config: ServerConfig;
  claude: ClaudeCli;
  agents: AgentService;
  runtimes: RuntimeStore;
  budget: BedrockBudgetTracker;
}): RouteTable {
  const { config, claude, agents, runtimes, budget } = deps;

  return {
    'GET /api/meta': async ({ res }) => {
      const list = await agents.snapshot();
      const budgetView = await budget.refresh().catch(() => budget.currentView);
      sendJSON(res, 200, {
        claudeBin: claude.bin,
        home: config.home,
        jobsDir: config.jobsDir,
        projectsDir: config.projectsDir,
        cwds: [...new Set(list.map((a) => a.cwd).filter((c): c is string => Boolean(c)))],
        runtimes: runtimeCatalogue(await runtimes.runtimeKeys(), { bedrock: budgetView }),
        defaultRuntime: DEFAULT_RUNTIME,
        defaultEffort: DEFAULT_EFFORT,
      });
    },
  };
}
