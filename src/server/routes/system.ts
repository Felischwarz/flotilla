import { pushState, suggestTopic, notifyPlain, setPush } from '../push.ts';
import { runtimeCatalogue, DEFAULT_RUNTIME, DEFAULT_EFFORT } from '../runtimes.ts';
import { systemMemory, processTable, attachedIds, processMemory } from '../memory.ts';
import { HOME, JOBS_DIR, PROJECTS_DIR } from '../config.ts';
import { CLAUDE_BIN } from '../claude.ts';
import { snapshot } from '../agents.ts';
import { refreshUsage, usageReport } from '../usage.ts';
import { getUi, saveUi } from '../ui-state.ts';
import { runtimeKeys } from '../runtime-keys.ts';
import { refreshBedrockBudget, budgetView } from '../bedrock-budget.ts';
import { contextReport } from '../context.ts';
import { sendJSON, readBody } from '../http.ts';
import { restartSelf } from '../lifecycle.ts';
import { autoStopPlan, autoStopHistory, autoStopRun } from '../auto-stop.ts';
import type { Routes } from '../types.ts';

export const systemRoutes: Routes = {
  'GET /api/restart-probe': async ({ res }) => sendJSON(res, 200, { pid: process.pid }),

  'POST /api/restart': async ({ res }) => {
    sendJSON(res, 200, { ok: true, pid: process.pid });
    restartSelf();
    return;
  },

  /* PUSH. The config lives on the server for the same reason `pinned` does:
     it is not a property of a browser. The notification has to go out while
     every window is closed — that is the entire point of it. */
  'GET /api/push': async ({ res }) => sendJSON(res, 200, await pushState()),

  'POST /api/push': async ({ req, res }) => {
    const b = await readBody(req);
    if (b.suggest) return sendJSON(res, 200, { topic: suggestTopic() });
    if (b.test) {
      try {
        await notifyPlain('flotilla', 'Test — the connection works.');
        return sendJSON(res, 200, { ok: true });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: String((e as Error)?.message || e) }); }
    }
    return sendJSON(res, 200, await setPush(b));
  },

  '* /api/context': async ({ res }) => sendJSON(res, 200, await contextReport()),

  '* /api/usage': async ({ res }) => {
    const idx = await refreshUsage();
    return sendJSON(res, 200, usageReport(idx));
  },

  /* RAM. The strip in the top bar asks without `procs` every few seconds and
     costs ~20 ms. The panel asks WITH it, which starts a `top` in the
     background (~8 s on a loaded machine) and answers with the previous one —
     `procs: null` only until the very first sample is in. */
  '* /api/memory': async ({ res, url }) => {
    const sys = await systemMemory();
    if (!url.searchParams.get('procs')) return sendJSON(res, 200, { sys });
    const [list, table] = await Promise.all([snapshot(), processTable()]);
    const st = await getUi();
    const plan = autoStopPlan(list, st, attachedIds(table));
    const procs = processMemory({
      agents: list.filter((a) => a.pid).map((a) => ({ pid: a.pid, id: a.id, name: a.name })),
      selfPid: process.pid,
    });
    const history = await autoStopHistory();
    const today = new Date().toDateString();
    const todays = history.filter((h) => h.ok && new Date(h.at).toDateString() === today);
    return sendJSON(res, 200, {
      sys,
      procs,
      autoStop: {
        ...plan,
        rows: plan.rows.map((r) => ({ ...r, bytes: procs?.agentBytes[r.pid] ?? null })),
        today: { count: todays.length, bytes: todays.reduce((s, h) => s + (h.bytes || 0), 0) },
        recent: history.slice(0, 8),
      },
    });
  },

  'POST /api/autostop': async ({ req, res }) => {
    const b = await readBody(req);
    const st = await getUi();
    if (b.min !== undefined) {
      const min = Number(b.min);
      if (!Number.isFinite(min) || min < 0 || min > 24 * 60) return sendJSON(res, 400, { error: 'bad min' });
      st.autoStop.min = min;
    }
    if (b.waiting !== undefined) st.autoStop.waiting = Boolean(b.waiting);
    saveUi();
    const out = { ok: true, autoStop: st.autoStop };
    if (b.now) Object.assign(out, await autoStopRun({ force: true }));
    return sendJSON(res, 200, out);
  },

  '* /api/bedrock-budget': async ({ res }) => {
    return sendJSON(res, 200, await refreshBedrockBudget());
  },

  '* /api/meta': async ({ res }) => {
    return sendJSON(res, 200, {
      claudeBin: CLAUDE_BIN,
      home: HOME,
      jobsDir: JOBS_DIR,
      projectsDir: PROJECTS_DIR,
      cwds: [...new Set((await snapshot()).map((a) => a.cwd).filter(Boolean))],
      runtimes: runtimeCatalogue(await runtimeKeys(), { bedrock: await refreshBedrockBudget().catch(() => budgetView) }),
      defaultRuntime: DEFAULT_RUNTIME,
      defaultEffort: DEFAULT_EFFORT,
    });
  },
};
