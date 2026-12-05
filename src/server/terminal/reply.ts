import * as pty from 'node-pty';
import type { IPty } from 'node-pty';
import { SHORT_ID, type ClaudeCli } from '../infra/claude.ts';

export interface SendReplyResult {
  ok: boolean;
  error?: string;
}

export function sendReplyToAgent(
  opts: { claude: ClaudeCli; home: string },
  id: string,
  text: string,
): Promise<SendReplyResult> {
  return new Promise<SendReplyResult>((resolve) => {
    if (!SHORT_ID.test(id || '')) {
      resolve({ ok: false, error: 'invalid id' });
      return;
    }
    if (!opts.claude.bin) {
      resolve({ ok: false, error: 'claude not found' });
      return;
    }
    const body = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!body) {
      resolve({ ok: false, error: 'empty text' });
      return;
    }

    let term: IPty | null = null;
    let done = false;
    let ready = false;
    let seen = '';

    const finish = (r: SendReplyResult) => {
      if (done) return;
      done = true;
      clearTimeout(hardStop);
      try {
        term?.kill();
      } catch {}
      resolve(r);
    };

    const hardStop = setTimeout(() => finish({ ok: false, error: 'Timeout — the prompt did not arrive' }), 30000);

    try {
      term = pty.spawn(opts.claude.bin, ['attach', id], {
        name: 'xterm-256color',
        cols: 120,
        rows: 32,
        cwd: opts.home,
        env: { ...process.env, TERM: 'xterm-256color' },
      });
    } catch (e) {
      finish({ ok: false, error: 'PTY: ' + (e instanceof Error ? e.message : String(e)) });
      return;
    }

    term.onExit(() => finish({ ok: false, error: 'Session is gone' }));
    term.onData((d) => {
      if (ready) return;
      seen += d;
      if (!seen.includes('❯')) return;
      ready = true;
      term?.write('\x1b[200~' + body + '\x1b[201~');
      setTimeout(() => {
        try {
          term?.write('\r');
        } catch {}
      }, 250);
      setTimeout(() => finish({ ok: true }), 1500);
    });
  });
}
