import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import * as pty from 'node-pty';
import type { IPty } from 'node-pty';
import { HOST, PORT, HOME } from './config.ts';
import { SHORT_ID, CLAUDE_BIN } from './claude.ts';
import { snapshot, agentsCache } from './agents.ts';
import { getUi, saveUi } from './ui-state.ts';
import { fromThisPage } from './http.ts';

// ---------------------------------------------------------------------------
// PTY — a real terminal running real `claude attach`. The human types into it.
// ---------------------------------------------------------------------------
// The terminal is the most dangerous door in the house: whoever holds the
// socket types into a live agent. Same rule as every HTTP request above.
export function attachPty(server: Server) {
  const wss = new WebSocketServer({ server, path: '/pty', verifyClient: ({ req }: { req: IncomingMessage }) => fromThisPage(req) });
  wss.on('connection', onConnection);
}

function onConnection(ws: WebSocket, req: IncomingMessage) {
  const u = new URL(req.url ?? '',`http://${HOST}:${PORT}`);
  const id = u.searchParams.get('id') || '';
  const cols = Math.max(40, Math.min(400, Number(u.searchParams.get('cols') || 120)));
  const rows = Math.max(10, Math.min(200, Number(u.searchParams.get('rows') || 32)));

  if (!SHORT_ID.test(id) || !CLAUDE_BIN) {
    ws.send(JSON.stringify({ t: 'fatal', msg: 'invalid session id, or claude not found' }));
    ws.close();
    return;
  }

  let term: IPty;
  try {
    term = pty.spawn(CLAUDE_BIN, ['attach', id], {
      name: 'xterm-256color',
      cols, rows,
      cwd: HOME,
      env: { ...process.env, TERM: 'xterm-256color', FORCE_COLOR: '3' },
    });
  } catch (e) {
    ws.send(JSON.stringify({ t: 'fatal', msg: 'PTY could not start: ' + (e instanceof Error ? e.message : String(e)) }));
    ws.close();
    return;
  }

  ws.send(JSON.stringify({ t: 'started', cmd: `claude attach ${id}`, pid: term.pid }));
  term.onData((d) => { try { ws.send(d); } catch {} });
  term.onExit(({ exitCode }) => {
    try { ws.send(JSON.stringify({ t: 'exit', code: exitCode })); ws.close(); } catch {}
  });

  ws.on('message', (raw, isBinary) => {
    const s = isBinary ? raw.toString('utf8') : raw.toString('utf8');
    if (s.startsWith('\x00resize:')) {
      const [c, r] = s.slice(8).split(',').map(Number);
      if (c > 0 && r > 0) { try { term.resize(Math.min(400, c), Math.min(200, r)); } catch {} }
      return;
    }
    try { term.write(s); } catch {}
  });

  // Closing the panel detaches. Per Claude Code's own contract, detaching never
  // stops a background session.
  ws.on('close', () => { try { term.kill(); } catch {} });
}

interface SendResult { ok: boolean; error?: string }

/* THE SAME SEND, WITHOUT A BROWSER.
 *
 * A reply from the phone must not be a second way of talking to an agent —
 * it is the dashboard's Send button, run here. Same `claude attach`, same
 * wait for the drawn prompt, same bracketed paste, same Enter. The wait is
 * the whole trick: `claude attach` prints "Attaching…" seconds before it can
 * hear anything, and text typed into that window is lost without a trace.
 * The `❯` is the first thing that means someone is listening.
 */
function sendToAgent(id: string, text: string): Promise<SendResult> {
  return new Promise<SendResult>((resolve) => {
    if (!SHORT_ID.test(id || '')) return resolve({ ok: false, error: 'invalid id' });
    if (!CLAUDE_BIN) return resolve({ ok: false, error: 'claude not found' });
    const body = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!body) return resolve({ ok: false, error: 'empty text' });

    let term: IPty | null = null, done = false, ready = false, seen = '';
    const finish = (r: SendResult) => {
      if (done) return; done = true;
      clearTimeout(hardStop);
      try { term?.kill(); } catch {}
      resolve(r);
    };
    const hardStop = setTimeout(() => finish({ ok: false, error: 'Timeout — the prompt did not arrive' }), 30000);

    try {
      term = pty.spawn(CLAUDE_BIN, ['attach', id], {
        name: 'xterm-256color', cols: 120, rows: 32, cwd: HOME,
        env: { ...process.env, TERM: 'xterm-256color' },
      });
    } catch (e) { return finish({ ok: false, error: 'PTY: ' + (e instanceof Error ? e.message : String(e)) }); }

    term.onExit(() => finish({ ok: false, error: 'Session is gone' }));
    term.onData((d) => {
      if (ready) return;
      seen += d;
      if (!seen.includes('❯')) return;
      ready = true;
      // CR would submit at every line break; LF is a newline inside the prompt.
      term.write('\x1b[200~' + body + '\x1b[201~');
      // The paste must land as one block before Enter follows on the same pipe.
      setTimeout(() => { try { term.write('\r'); } catch {} }, 250);
      // And Enter must reach the daemon before we detach out from under it.
      setTimeout(() => finish({ ok: true }), 1500);
    });
  });
}

/** What the phone's reply actually does. Answering is reading, so the unread
 *  mark comes off here too — otherwise every reply sent from the phone leaves a dot. */
export async function routeReply(id: string, text: string) {
  const a = (await snapshot()).find((x) => x.id === id);
  if (!a) return { ok: false, error: 'no agent with #' + id };
  const r = await sendToAgent(id, text);
  if (r.ok) {
    const u = await getUi();
    delete u.unread[a.id || ('sess:' + a.sessionId)];
    saveUi();
    agentsCache.at = 0;
  }
  return { ...r, name: a.name || id };
}
