import fsp from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Body } from './types.ts';
import { PUBLIC_DIR, PORT } from './config.ts';

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

export function sendJSON(res: ServerResponse, code: number, obj: unknown) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

/** Raw bytes, for uploads. Resolves null if the limit is exceeded. */
export function readRaw(req: IncomingMessage, limit: number) {
  return new Promise<Buffer | null>((resolve) => {
    let n = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > limit) { resolve(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}

export function readBody(req: IncomingMessage, limit = 1024 * 512) {
  return new Promise<Body>((resolve, reject) => {
    let n = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { n += c.length; if (n > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

export async function serveStatic(res: ServerResponse, pathname: string) {
  const rel = (pathname === '/' ? '/index.html' : pathname).replace(/^\/+/, '');
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403).end('forbidden'); return; }
  try {
    const data = await fsp.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
}

/* ONLY THIS PAGE MAY DRIVE THE SERVER. Binding 127.0.0.1 keeps other machines
   out, not other websites: any page open in the same browser can reach
   127.0.0.1 as well. A form post or a no-cors fetch needs no preflight, and a
   WebSocket is not covered by CORS at all, so without a check a page you merely
   visit could start an agent or type into one of its terminals. Two headers
   close that. Host must name this machine, which defeats DNS rebinding (a
   hostile domain re-pointed at 127.0.0.1 still sends its own name). Origin,
   which a browser attaches to every cross-origin request and every WebSocket
   handshake, must be this page or absent; absent means curl or another local
   program, which could run `claude` directly anyway. */
const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
export function fromThisPage(req: IncomingMessage) {
  const host = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(String(req.headers.host || ''));
  if (!host || !LOCAL_NAMES.has(host[1].toLowerCase()) || Number(host[2] || 80) !== PORT) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    const o = new URL(origin);
    return o.protocol === 'http:' && LOCAL_NAMES.has(o.hostname.toLowerCase()) && Number(o.port || 80) === PORT;
  } catch { return false; }
}
