import type { Layout } from '../../shared/types.ts';
import { HOME } from '../config.ts';
import { snapshot } from '../agents.ts';
import { getUi, ensureWs, saveUi } from '../ui-state.ts';
import { readBody, sendJSON } from '../http.ts';
import { sseTo, liveByWs } from '../feed.ts';
import { underRoot, repoRootOf, checkRoot, newWsName } from '../workspaces.ts';
import type { Routes, SseClient } from '../types.ts';

export const workspacesRoutes: Routes = {
  // The whole visual arrangement lives here, so a reload, a server restart and
  // a reboot all come back to the same desk.
  // A layout is only ever REPLACED, never deleted: a post without one is a
  // bug in a page, and a bug must not be able to take a desk with it.
  // The other windows of the same workspace get it at once, so two tabs of
  // one desk stop overwriting each other with what they remembered.
  'POST /api/workspace': async ({ req, res }) => {
    const b = await readBody(req, 8 * 1024 * 1024);
    const u = await getUi();
    const name = String(b.name || 'main').slice(0, 64);
    if (!b.layout || !Array.isArray((b.layout as Partial<Layout>).cols)) return sendJSON(res, 400, { error: 'no layout' });
    const layout = b.layout as Layout;
    u.workspaces[name] = layout;
    ensureWs(u, name).usedAt = Date.now();
    saveUi();
    sseTo((c: SseClient) => c.ws === name, 'layout', { name, layout, from: b.from || null });
    return sendJSON(res, 200, { ok: true });
  },

  'GET /api/workspaces': async ({ res }) => {
    const u = await getUi();
    const agents = await snapshot();
    const live = liveByWs();
    const list = Object.entries(u.wsInfo).map(([name, i]) => {
      const mine = agents.filter((a) => !a.archived && underRoot(a.cwd, i.root));
      return {
        name, title: i.title || '', root: i.root, hidden: Boolean(i.hidden),
        createdAt: i.createdAt || 0, usedAt: i.usedAt || 0,
        panes: (u.workspaces[name]?.cols || []).reduce((s, c) => s + (c.panes?.length || 0), 0),
        agents: mine.length, unread: mine.filter((a) => a.unread).length,
        live: live[name] || 0,
      };
    });
    // the folders agents actually work in, a nested one counted with the one around it
    const roots = new Map();
    for (const a of agents) if (a.cwd && !a.archived) { const r = repoRootOf(a.cwd); roots.set(r, (roots.get(r) || 0) + 1); }
    const kept = new Map();
    for (const r of [...roots.keys()].sort((x, y) => x.length - y.length)) {
      const outer = [...kept.keys()].find((k) => underRoot(r, k));
      if (outer) kept.set(outer, kept.get(outer) + roots.get(r)); else kept.set(r, roots.get(r));
    }
    const folders = [...kept].map(([root, n]) => ({ root, agents: n, covered: list.some((w) => w.root === root) }))
      .sort((x, y) => y.agents - x.agents);
    return sendJSON(res, 200, { workspaces: list, folders, home: HOME });
  },

  'POST /api/workspaces': async ({ req, res }) => {
    const b = await readBody(req);
    const u = await getUi();
    if (b.action === 'create') {
      const r = await checkRoot(b.root);
      if (r.error) return sendJSON(res, 400, r);
      const name = newWsName(u, r.root as string);
      u.wsInfo[name] = { root: r.root as string, title: String(b.title || '').trim().slice(0, 80), createdAt: Date.now(), usedAt: Date.now() };
      u.workspaces[name] ||= { cols: [] };
      saveUi();
      return sendJSON(res, 200, { ok: true, name, ws: u.wsInfo[name] });
    }
    if (b.action === 'update') {
      const name = String(b.name || '');
      const info = u.wsInfo[name];
      if (!info) return sendJSON(res, 404, { error: 'Unknown workspace: ' + name });
      if (b.root !== undefined) { const r = await checkRoot(b.root); if (r.error) return sendJSON(res, 400, r); info.root = r.root as string; }
      if (b.title !== undefined) info.title = String(b.title).trim().slice(0, 80);
      if (b.hidden !== undefined) info.hidden = name === 'main' ? false : Boolean(b.hidden);
      if (b.allFolders !== undefined) info.allFolders = Boolean(b.allFolders);
      saveUi();
      sseTo((c: SseClient) => c.ws === name, 'wsinfo', { name, ws: info });
      return sendJSON(res, 200, { ok: true, ws: info });
    }
    return sendJSON(res, 400, { error: 'bad action' });
  },
};
