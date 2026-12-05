import type { IncomingMessage, ServerResponse } from 'node:http';
import { fromThisPage, sendJSON, serveStatic } from './http.ts';

export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
}

export type RouteHandler = (ctx: RouteContext) => unknown;
export type HttpMethod = 'GET' | 'POST';
export type RouteKey = `${HttpMethod} ${string}`;
export type RouteTable = Partial<Record<RouteKey, RouteHandler>>;

export function createRequestHandler(opts: {
  host: string;
  port: number;
  publicDir: string;
  routes: RouteTable;
}) {
  const { host, port, publicDir, routes } = opts;

  return async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!fromThisPage(req, port)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('forbidden: flotilla only answers its own page\n');
      return;
    }

    const url = new URL(req.url || '/', `http://${host}:${port}`);
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    const route = method ? routes[`${method} ${url.pathname}` as RouteKey] : undefined;

    try {
      if (route) {
        await route({ req, res, url });
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        sendJSON(res, 404, { error: 'not found' });
        return;
      }
      await serveStatic(res, publicDir, url.pathname);
    } catch (e) {
      sendJSON(res, 500, { error: String((e as Error)?.message || e) });
    }
  };
}
