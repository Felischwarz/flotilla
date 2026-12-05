import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../config.ts';
import { SHORT_ID, runClaude } from '../claude.ts';
import { agentsCache } from '../agents.ts';
import { getDrafts, setDraft } from '../drafts.ts';
import { getUi, saveUi, ensureWs } from '../ui-state.ts';
import { readBody, sendJSON, readRaw } from '../http.ts';
import type { Body, Routes } from '../types.ts';

export const marksRoutes: Routes = {
  'POST /api/read': async ({ req, res }) => {
    const b = await readBody(req);
    const u = await getUi();
    if (!b.key) return sendJSON(res, 400, { error: 'bad key' });
    const key = b.key as string;
    if (b.unread) u.unread[key] = { at: Date.now(), lane: u.lanes[key] || null };
    else delete u.unread[key];
    saveUi();
    return sendJSON(res, 200, { ok: true });
  },

  /* With workspaces, "everything" is everything IN THIS WINDOW: the browser
     sends the keys it shows. Clearing all of them from a second workspace
     would wipe the unread marks of a folder you are not even looking at.
     No `keys` = the old meaning, for a tab still running the old page. */
  'POST /api/read-all': async ({ req, res }) => {
    const b = await readBody(req, 4 * 1024 * 1024).catch((): Body => ({}));
    const u = await getUi();
    if (Array.isArray(b.keys)) for (const k of b.keys as string[]) delete u.unread[k];
    else u.unread = {};
    saveUi();
    return sendJSON(res, 200, { ok: true });
  },

  'POST /api/archive': async ({ req, res }) => {
    const b = await readBody(req);
    const u = await getUi();
    if (!b.key) return sendJSON(res, 400, { error: 'bad key' });
    const key = b.key as string;
    const out = { ok: true, cmd: null };
    if (b.archived) {
      u.archived[key] = Date.now();
      delete u.unread[key];
      // A pin means "keep it in sight"; the archive is the opposite room. The
      // two cannot both be true, and a pin on a row that cannot be drawn is a
      // ghost you can never take off again.
      delete u.pinned[key];
      // Archiving is a dashboard-side hide. Stopping is what actually frees
      // the ~460 MB, so it is offered here — but it is a real mutation and is
      // therefore always reported back as the command it ran.
      if (b.stop && SHORT_ID.test(key)) {
        const r = await runClaude(['stop', key]);
        agentsCache.at = 0;
        Object.assign(out, r);
      }
    } else delete u.archived[key];
    saveUi();
    return sendJSON(res, 200, out);
  },

  /* PINNED sits beside ARCHIVED, and for the same reason: it is a mark YOU
     put on an agent, so it has to survive a reload and be there in the second
     window too. The value is WHEN it was pinned — the newest pin goes on top,
     so pinning a second chat never pushes the first one out of view. */
  'POST /api/pin': async ({ req, res }) => {
    const b = await readBody(req);
    const u = await getUi();
    if (!b.key) return sendJSON(res, 400, { error: 'bad key' });
    const key = b.key as string;
    if (b.pinned) u.pinned[key] = Date.now(); else delete u.pinned[key];
    saveUi();
    return sendJSON(res, 200, { ok: true, pinned: Boolean(b.pinned) });
  },

  'POST /api/prefs': async ({ req, res }) => {
    const b = await readBody(req);
    const u = await getUi();
    u.prefs = { ...u.prefs, ...(b.prefs || {}) };
    saveUi();
    return sendJSON(res, 200, { prefs: u.prefs });
  },

  '* /api/ui-state': async ({ res, url }) => {
    const wsName = String(url.searchParams.get('ws') || 'main').slice(0, 64);
    const st = await getUi();
    return sendJSON(res, 200, {
      prefs: st.prefs,
      workspaces: st.workspaces,
      ws: ensureWs(st, wsName),      // the folder of the window that asked
      wsInfo: st.wsInfo,
      archived: Object.keys(st.archived).length,
      unread: Object.keys(st.unread).length,
      pinned: Object.keys(st.pinned).length,
    });
  },

  /* Attachments. A browser is never told the real path of a dropped file, so
     the file has to be written somewhere the agent can read and then referred
     to by path — which is exactly what Claude Code's own Remote Control does
     with attachments from the phone. It lands in OUR data dir, never in your
     repo, and the reference goes into the prompt as plain text. */
  'POST /api/attach': async ({ req, res }) => {
    const raw = String(req.headers['x-filename'] || 'file');
    let name = path.basename(decodeURIComponent(raw)).replace(/[/\\]/g, '');
    name = name.replace(/[^\w.\- ()\[\]]+/g, '_').slice(0, 120) || 'file';
    if (name.startsWith('.')) name = '_' + name;

    const buf = await readRaw(req, 32 * 1024 * 1024);
    if (!buf) return sendJSON(res, 413, { error: 'File too large (limit 32 MB)' });

    const day = new Date().toISOString().slice(0, 10);
    const dir = path.join(DATA_DIR, 'attachments', day);
    await fsp.mkdir(dir, { recursive: true });

    // never overwrite: two files called notes.pdf are two different files
    let file = path.join(dir, name), n = 1;
    const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
    while (true) {
      try { await fsp.access(file); file = path.join(dir, `${stem}-${n++}${ext}`); }
      catch { break; }
    }
    await fsp.writeFile(file, buf);
    return sendJSON(res, 200, { path: file, name: path.basename(file), size: buf.length });
  },

  'GET /api/drafts': async ({ res }) => sendJSON(res, 200, { drafts: await getDrafts() }),

  'POST /api/drafts': async ({ req, res }) => {
    const b = await readBody(req, 4 * 1024 * 1024); // pages of ideas are expected
    if (typeof b.key !== 'string' || !b.key) return sendJSON(res, 400, { error: 'bad key' });
    const d = await setDraft(b.key, typeof b.text === 'string' ? b.text : '');
    return sendJSON(res, 200, { ok: true, count: Object.keys(d).length });
  },
};
