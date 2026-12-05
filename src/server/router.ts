import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Routes } from './types.ts';
import { HOST, PORT } from './config.ts';
import { fromThisPage, serveStatic, sendJSON } from './http.ts';
import { agentsRoutes } from './routes/agents.ts';
import { marksRoutes } from './routes/marks.ts';
import { workspacesRoutes } from './routes/workspaces.ts';
import { systemRoutes } from './routes/system.ts';

const ROUTES: Routes = { ...agentsRoutes, ...marksRoutes, ...workspacesRoutes, ...systemRoutes };

export async function handleRequest(req: IncomingMessage, res: ServerResponse) {
  if (!fromThisPage(req)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('forbidden: flotilla only answers its own page\n');
  }
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  /* A route that names no method answers every method, exactly as the one
     long if-chain this table replaced did. */
  const route = ROUTES[`${req.method} ${url.pathname}`] || ROUTES[`* ${url.pathname}`];
  try {
    if (route) return await route({ req, res, url });
    return await serveStatic(res, url.pathname);
  } catch (e) {
    return sendJSON(res, 500, { error: String((e as Error)?.message || e) });
  }
}
