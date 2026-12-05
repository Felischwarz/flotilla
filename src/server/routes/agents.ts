import fsp from 'node:fs/promises';
import { agentKey } from '../../shared/agent.ts';
import type { AgentAction } from '../../shared/protocol.ts';
import type { AgentFeed } from '../agents/feed.ts';
import type { AgentService } from '../agents/service.ts';
import { SHORT_ID, type ClaudeCli } from '../infra/claude.ts';
import { readBody, sendJSON } from '../infra/http.ts';
import type { RouteTable } from '../infra/router.ts';
import type { BedrockBudgetTracker } from '../runtimes/bedrock-budget.ts';
import { agentIdFromDispatch, DEFAULT_EFFORT, DEFAULT_RUNTIME, RUNTIMES } from '../runtimes/catalogue.ts';
import type { RuntimeStore } from '../runtimes/keys.ts';
import type { UiStateStore } from '../state/ui-state.ts';
import { sendReplyToAgent } from '../terminal/reply.ts';

const ACTIONS = new Set<string>(['stop', 'respawn', 'rm']);

export function createAgentRoutes(deps: {
  home: string;
  claude: ClaudeCli;
  agents: AgentService;
  feed: AgentFeed;
  uiState: UiStateStore;
  runtimes: RuntimeStore;
  budget: BedrockBudgetTracker;
}): RouteTable {
  const { home, claude, agents, feed, uiState, runtimes, budget } = deps;

  return {
    'GET /api/agents': async ({ res }) => {
      sendJSON(res, 200, { seq: feed.seq, agents: await agents.snapshot() });
    },

    'GET /api/events': ({ req, res }) => {
      feed.subscribe(req, res);
    },

    'POST /api/action': async ({ req, res }) => {
      const b = await readBody(req);
      const sub = String(b.action || '');
      if (!ACTIONS.has(sub)) return sendJSON(res, 400, { error: 'unknown action' });
      const id = String(b.id || '');
      if (!SHORT_ID.test(id)) return sendJSON(res, 400, { error: 'invalid id' });

      if (sub === 'respawn' && (await agents.snapshot()).find((a) => a.id === id)?.runtime === 'bedrock') {
        const why = await budget.blockedReason();
        if (why) return sendJSON(res, 403, { error: why });
      }

      const result = await claude.run([sub as AgentAction, id]);
      agents.invalidate();
      return sendJSON(res, 200, result);
    },

    'POST /api/reply': async ({ req, res }) => {
      const b = await readBody(req, 4 * 1024 * 1024);
      const id = String(b.id || '');
      if (!SHORT_ID.test(id)) return sendJSON(res, 400, { error: 'invalid id' });

      const target = (await agents.snapshot()).find((a) => a.id === id);
      if (!target) return sendJSON(res, 502, { ok: false, error: `no agent with #${id}` });

      const result = await sendReplyToAgent({ claude, home }, id, String(b.text || ''));
      if (result.ok) {
        await uiState.setUnread(agentKey(target), false);
        agents.invalidate();
      }
      return sendJSON(res, result.ok ? 200 : 502, { ...result, name: target.name || id });
    },

    'POST /api/dispatch': async ({ req, res }) => {
      const b = await readBody(req);
      const prompt = String(b.prompt || '').trim();
      if (!prompt) return sendJSON(res, 400, { error: 'empty prompt' });
      const cwd = String(b.cwd || '').trim();
      if (!cwd) return sendJSON(res, 400, { error: 'no directory' });

      try {
        const st = await fsp.stat(cwd);
        if (!st.isDirectory()) throw new Error('not a dir');
      } catch {
        return sendJSON(res, 400, { error: `Directory does not exist: ${cwd}` });
      }

      const runtime = RUNTIMES[String(b.runtime || '')] ? String(b.runtime) : DEFAULT_RUNTIME;
      const model = String(b.model || '');
      if (runtime === 'bedrock') {
        const why = await budget.blockedReason();
        if (why) return sendJSON(res, 403, { error: why });
      }

      let settingsFile: string | null = null;
      if (runtime !== DEFAULT_RUNTIME) {
        try {
          settingsFile = await runtimes.settingsFileFor(runtime, {
            model,
            effort: String(b.effort || DEFAULT_EFFORT),
          });
        } catch (e) {
          return sendJSON(res, 400, { error: String((e as Error)?.message || e) });
        }
      }

      const args = ['--bg'];
      if (b.name) args.push('--name', String(b.name));
      if (model && runtime === DEFAULT_RUNTIME) args.push('--model', model);
      args.push('--effort', String(b.effort || DEFAULT_EFFORT));
      if (b.agent) args.push('--agent', String(b.agent));
      if (b.permissionMode) args.push('--permission-mode', String(b.permissionMode));

      if (runtime !== DEFAULT_RUNTIME && !settingsFile) {
        return sendJSON(res, 500, { error: `${runtime}: no settings file written — not started` });
      }
      if (settingsFile) args.push('--settings', settingsFile);
      args.push(prompt);

      const result = await claude.run(args, { cwd, timeout: 60000 });
      if (result.ok) await runtimes.noteRuntime(agentIdFromDispatch(result.stdout), runtime);
      agents.invalidate();
      return sendJSON(res, 200, { ...result, runtime });
    },

    'POST /api/read': async ({ req, res }) => {
      const b = await readBody(req);
      if (typeof b.key !== 'string' || !b.key) return sendJSON(res, 400, { error: 'bad key' });
      await uiState.setUnread(b.key, Boolean(b.unread));
      return sendJSON(res, 200, { ok: true });
    },

    'POST /api/archive': async ({ req, res }) => {
      const b = await readBody(req);
      if (typeof b.key !== 'string' || !b.key) return sendJSON(res, 400, { error: 'bad key' });
      const key = b.key;
      const archived = Boolean(b.archived);
      await uiState.setArchived(key, archived);

      const out: Record<string, unknown> = { ok: true, cmd: null };
      if (archived && b.stop && SHORT_ID.test(key)) {
        const result = await claude.run(['stop', key]);
        agents.invalidate();
        Object.assign(out, result);
      }
      return sendJSON(res, 200, out);
    },
  };
}
