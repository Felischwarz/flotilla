import { HOST, PORT } from './config.js';
import { fromThisPage, serveStatic, sendJSON } from './http.js';
import { agentsRoutes } from './routes/agents.js';
import { marksRoutes } from './routes/marks.js';
import { workspacesRoutes } from './routes/workspaces.js';
import { systemRoutes } from './routes/system.js';

const ROUTES = { ...agentsRoutes, ...marksRoutes, ...workspacesRoutes, ...systemRoutes };

export async function handleRequest(req, res) {
  if (!fromThisPage(req)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('forbidden: flotilla only answers its own page\n');
  }
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  /* A route that names no method answers every method, exactly as the one
     long if-chain this table replaced did. */
  const route = ROUTES[`${req.method} ${url.pathname}`] || ROUTES[`* ${url.pathname}`];
  try {
    if (route) return await route({ req, res, url });
    return await serveStatic(req, res, url.pathname);
  } catch (e) {
    return sendJSON(res, 500, { error: String(e?.message || e) });
  }
}
