import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

export type JsonBody = Record<string, unknown>;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function sendJSON(res: ServerResponse, code: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

export function readBody(req: IncomingMessage, limit = 1024 * 512): Promise<JsonBody> {
  return new Promise<JsonBody>((resolve, reject) => {
    let n = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      n += chunk.length;
      if (n > limit) {
        reject(new Error('body too large'));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(parsed && typeof parsed === 'object' ? (parsed as JsonBody) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

export async function serveStatic(res: ServerResponse, publicDir: string, pathname: string): Promise<void> {
  const rel = (pathname === '/' ? '/index.html' : pathname).replace(/^\/+/, '');
  const root = path.resolve(publicDir);
  const file = path.resolve(root, rel);
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const data = await fsp.readFile(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
}

export function fromThisPage(req: IncomingMessage, port: number): boolean {
  const host = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(String(req.headers.host || ''));
  if (!host || !LOCAL_NAMES.has(host[1].toLowerCase()) || Number(host[2] || 80) !== port) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    const o = new URL(origin);
    return o.protocol === 'http:' && LOCAL_NAMES.has(o.hostname.toLowerCase()) && Number(o.port || 80) === port;
  } catch {
    return false;
  }
}
