import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { RUNTIMES, DEFAULT_RUNTIME, DEFAULT_EFFORT, agentIdFromDispatch } from '../runtimes.ts';
import { JOBS_DIR } from '../config.ts';
import { SHORT_ID, runClaude, CLAUDE_BIN } from '../claude.ts';
import { snapshot, agentsCache } from '../agents.ts';
import { findTranscript, readFrom, parseTranscript, readTail } from '../transcript.ts';
import { settingsFileFor, noteRuntime } from '../runtime-keys.ts';
import { bedrockBlocked } from '../bedrock-budget.ts';
import { routeReply } from '../pty.ts';
import { sendJSON, readBody } from '../http.ts';
import { feedSeq, sseClients } from '../feed.ts';
import type { Routes } from '../types.ts';

const ACTIONS = new Set(['stop', 'respawn', 'rm']);

export const agentsRoutes: Routes = {
  // The sequence number goes with it: this is also how a browser that lost
  // track of the delta feed gets back in step.
  '* /api/agents': async ({ res }) => sendJSON(res, 200, { seq: feedSeq, agents: await snapshot() }),

  '* /api/events': async ({ req, res, url }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`event: ping\ndata: ${Date.now()}\n\n`);
    // `seq: null`, never a number: a fresh connection has no base to apply a
    // difference to, so its first message is always the whole list.
    // `ws` is which workspace the window shows — it is how the workspace list
    // knows which ones have a window open right now (a tab from before
    // workspaces existed sends none and is the main one)
    const client = { res, seq: null, ws: String(url.searchParams.get('ws') || 'main').slice(0, 64) };
    sseClients.add(client);
    req.on('close', () => sseClients.delete(client));
    return;
  },

  '* /api/transcript': async ({ res, url }) => {
    const sid = url.searchParams.get('session') || '';
    const file = await findTranscript(sid);
    // 200, not 404: a just-started agent has no transcript for a second or
    // two, and a red console error for a normal state is noise, not news.
    if (!file) return sendJSON(res, 200, { error: 'No transcript yet', sessionId: sid, events: [], offset: 0 });

    // `from` turns this into a delta read: only what was appended since.
    // That is what makes a live conversation cheap instead of a re-render.
    const fromRaw = url.searchParams.get('from');
    if (fromRaw != null) {
      const from = Math.max(0, Number(fromRaw) || 0);
      const { text, offset, size } = await readFrom(file, from);
      return sendJSON(res, 200, { sessionId: sid, delta: true, offset, size, events: parseTranscript(text) });
    }

    const max = Math.min(Number(url.searchParams.get('max') || 1_500_000), 40_000_000);
    const { text, truncated, size } = await readTail(file, max);
    const events = parseTranscript(text);
    return sendJSON(res, 200, { sessionId: sid, file, size, truncated, shown: max, offset: size, events });
  },

  '* /api/timeline': async ({ res, url }) => {
    const id = url.searchParams.get('id') || '';
    if (!SHORT_ID.test(id)) return sendJSON(res, 400, { error: 'bad id' });
    try {
      const raw = await fsp.readFile(path.join(JOBS_DIR, id, 'timeline.jsonl'), 'utf8');
      const rows = raw.split('\n').filter(Boolean).map((l): unknown => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      return sendJSON(res, 200, { rows });
    } catch { return sendJSON(res, 200, { rows: [] }); }
  },

  'POST /api/action': async ({ req, res }) => {
    const b = await readBody(req);
    const sub = String(b.action);
    if (!ACTIONS.has(sub)) return sendJSON(res, 400, { error: 'unknown action' });
    const id = String(b.id || '');
    if (!SHORT_ID.test(id)) return sendJSON(res, 400, { error: 'invalid id' });
    if (sub === 'respawn' && (await snapshot()).find((a) => a.id === id)?.runtime === 'bedrock') {
      const why = await bedrockBlocked();
      if (why) return sendJSON(res, 403, { error: why });
    }
    const r = await runClaude([sub, id]);
    agentsCache.at = 0;
    return sendJSON(res, 200, r);
  },

  /* The page's Send button. The same send a reply from the phone uses: attach,
     wait for the drawn prompt, paste, Enter. A stopped agent wakes on attach. */
  'POST /api/reply': async ({ req, res }) => {
    const b = await readBody(req, 4 * 1024 * 1024);
    const id = String(b.id || '');
    if (!SHORT_ID.test(id)) return sendJSON(res, 400, { error: 'invalid id' });
    const r = await routeReply(id, String(b.text || ''));
    return sendJSON(res, r.ok ? 200 : 502, r);
  },

  'POST /api/dispatch': async ({ req, res }) => {
    const b = await readBody(req);
    const prompt = String(b.prompt || '').trim();
    if (!prompt) return sendJSON(res, 400, { error: 'empty prompt' });
    const cwd = String(b.cwd || '').trim();
    if (!cwd) return sendJSON(res, 400, { error: 'no directory' });
    try {
      const st = await fsp.stat(cwd);
      if (!st.isDirectory()) throw new Error('not a dir');
    } catch { return sendJSON(res, 400, { error: 'Directory does not exist: ' + cwd }); }

    const runtime = RUNTIMES[String(b.runtime || '')] ? String(b.runtime) : DEFAULT_RUNTIME;
    const model = String(b.model || '');
    if (runtime === 'bedrock') {
      const why = await bedrockBlocked();
      if (why) return sendJSON(res, 403, { error: why });
    }

    /* Written before the spawn so a missing key fails HERE, with a sentence,
       instead of becoming an agent that dies on its first request. */
    let settingsFile: string | null = null;
    if (runtime !== DEFAULT_RUNTIME) {
      try {
        settingsFile = await settingsFileFor(runtime, { model, effort: String(b.effort || DEFAULT_EFFORT) });
      } catch (e) {
        return sendJSON(res, 400, { error: String((e as Error)?.message || e) });
      }
    }

    // argv array — a prompt can never become a command.
    const args = ['--bg'];
    if (b.name) args.push('--name', String(b.name));
    /* On an overridden runtime the model rides in ANTHROPIC_MODEL instead, so
       that the choice has one owner. Passing --model too would let the flag
       and the env block disagree about what is running. */
    if (model && runtime === DEFAULT_RUNTIME) args.push('--model', model);
    /* Always explicit: left out, a session inherits whatever effort Claude
       Code last saved as the user default — a `/effort max` typed weeks ago
       in some other pane would silently decide what every new agent costs. */
    args.push('--effort', String(b.effort || DEFAULT_EFFORT));
    if (b.agent) args.push('--agent', String(b.agent));
    if (b.permissionMode) args.push('--permission-mode', String(b.permissionMode));
    /* A non-native runtime WITHOUT a settings file would be a Claude run
       under a false name: the command would look normal, the agent would
       run on the Anthropic API, and the only trace would be a model name in
       the transcript that nobody checks. Better not to start at all. */
    if (runtime !== DEFAULT_RUNTIME && !settingsFile) {
      return sendJSON(res, 500, { error: `${runtime}: no settings file written — not started` });
    }
    if (settingsFile) args.push('--settings', settingsFile);
    args.push(prompt);

    const r = await runClaude(args, { cwd, timeout: 60000 });
    if (r.ok) await noteRuntime(agentIdFromDispatch(r.stdout), runtime);
    agentsCache.at = 0;
    return sendJSON(res, 200, { ...r, runtime });
  },

  'POST /api/open-terminal': async ({ req, res }) => {
    const b = await readBody(req);
    if (!SHORT_ID.test(String(b.id || ''))) return sendJSON(res, 400, { error: 'invalid id' });
    const backTo = String(b.backTo || 'Google Chrome').replace(/["\\]/g, '');
    // A wrapper that: attaches, and on detach brings your browser back and
    // closes its own window. `open -a` needs no automation permission.
    const script = `${JSON.stringify(CLAUDE_BIN)} attach ${b.id}; open -a ${JSON.stringify(backTo)} >/dev/null 2>&1; osascript -e 'tell application "Terminal" to close (every window whose name contains "flotilla")' >/dev/null 2>&1 &`;
    const osa = [
      '-e', 'tell application "Terminal"',
      '-e', 'activate',
      '-e', `do script ${JSON.stringify(script)}`,
      '-e', 'set custom title of front window to "flotilla"',
      '-e', 'end tell',
    ];
    const r = await new Promise((resolve) => {
      execFile('/usr/bin/osascript', osa, { timeout: 15000 }, (err, so, se) => {
        resolve({ ok: !err, stdout: String(so || ''), stderr: String(se || err?.message || ''), cmd: `claude attach ${b.id}  (Terminal.app)` });
      });
    });
    return sendJSON(res, 200, r);
  },
};
