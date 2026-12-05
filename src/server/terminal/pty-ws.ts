import type { IncomingMessage, Server } from 'node:http';
import * as pty from 'node-pty';
import type { IPty } from 'node-pty';
import { WebSocketServer, type WebSocket } from 'ws';
import { parsePtyResize, type PtyServerMessage } from '../../shared/protocol.ts';
import { SHORT_ID, type ClaudeCli } from '../infra/claude.ts';
import { fromThisPage } from '../infra/http.ts';

function sendControl(ws: WebSocket, msg: PtyServerMessage): void {
  try {
    ws.send(JSON.stringify(msg));
  } catch {}
}

export function attachPtyServer(
  server: Server,
  opts: { host: string; port: number; home: string; claude: ClaudeCli },
): WebSocketServer {
  const { host, port, home, claude } = opts;

  const wss = new WebSocketServer({
    server,
    path: '/pty',
    verifyClient: ({ req }: { req: IncomingMessage }) => fromThisPage(req, port),
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const u = new URL(req.url ?? '', `http://${host}:${port}`);
    const id = u.searchParams.get('id') || '';
    const cols = Math.max(40, Math.min(400, Number(u.searchParams.get('cols') || 120)));
    const rows = Math.max(10, Math.min(200, Number(u.searchParams.get('rows') || 32)));

    if (!SHORT_ID.test(id) || !claude.bin) {
      sendControl(ws, { t: 'fatal', msg: 'invalid session id, or claude not found' });
      ws.close();
      return;
    }

    let term: IPty;
    try {
      term = pty.spawn(claude.bin, ['attach', id], {
        name: 'xterm-256color',
        cols,
        rows,
        cwd: home,
        env: { ...process.env, TERM: 'xterm-256color', FORCE_COLOR: '3' },
      });
    } catch (e) {
      sendControl(ws, { t: 'fatal', msg: 'PTY could not start: ' + (e instanceof Error ? e.message : String(e)) });
      ws.close();
      return;
    }

    sendControl(ws, { t: 'started', cmd: `claude attach ${id}`, pid: term.pid });
    term.onData((d) => {
      try {
        ws.send(d);
      } catch {}
    });
    term.onExit(({ exitCode }) => {
      sendControl(ws, { t: 'exit', code: exitCode });
      try {
        ws.close();
      } catch {}
    });

    ws.on('message', (raw) => {
      const s = raw.toString('utf8');
      const resized = parsePtyResize(s);
      if (resized) {
        try {
          term.resize(Math.min(400, resized.cols), Math.min(200, resized.rows));
        } catch {}
        return;
      }
      try {
        term.write(s);
      } catch {}
    });

    ws.on('close', () => {
      try {
        term.kill();
      } catch {}
    });
  });

  return wss;
}
