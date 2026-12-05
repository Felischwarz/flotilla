import fsp from 'node:fs/promises';
import path from 'node:path';
import { processTable, attachedIds, lastAgentBytes } from './memory.ts';
import { DATA_DIR } from './config.ts';
import { SHORT_ID, CLAUDE_BIN, runClaude } from './claude.ts';
import { refreshAgents, snapshot, agentsCache } from './agents.ts';
import { ensureDataDir } from './store.ts';
import { getUi, saveUi } from './ui-state.ts';
import type { Agent, Lane } from '../shared/types.ts';
import type { UiState } from './types.ts';

// ---------------------------------------------------------------------------
// AUTO-STOP — a finished agent gives its RAM back after an hour.
//
// Measured 2026-09-23: the daemon keeps a background agent's process alive
// after it is done, with no idle timeout. Twelve finished agents sat on 5.1 GB
// of a machine that was already deep into swap — each one ~0.5 GB (the
// `claude` process, its terminal host and every MCP server it started), all of
// it doing nothing.
//
// `claude stop` keeps the conversation; `claude attach` (the Reply button)
// resumes it where it was. And an hour is not an arbitrary number: it is the
// prompt cache's lifetime (`ephemeral_1h_input_tokens`). An agent idle for an
// hour pays a full cache write on its next prompt whether its process lived
// through the hour or not — so stopping it then costs no tokens, only the few
// seconds a resume takes.
//
// ONE derivation (`autoStopPlan`) answers both "whom do I stop" for the tick and
// "when will this one stop" for the panel, so the countdown you read is the
// rule that runs.
// ---------------------------------------------------------------------------
interface AutoStopEntry { at: number; id: string; name: string; lane: Lane; force: boolean; idleMin: number; bytes: number | null; ok: boolean; error?: string }
interface StopRow { id: string | null; key: string; pid: number; name: string; lane: Lane | undefined; idleSince: number | null; stopAt: number | null; hold: string | null }

const AUTO_STOP_LOG = path.join(DATA_DIR, 'auto-stop.log');
let autoStopRecent: AutoStopEntry[] | null = null;          // newest first, loaded from the log once

const tsOf = (v: number | string | null | undefined) => (typeof v === 'number' ? v : (Date.parse(v || '') || 0));

/** Every living agent, with either the moment it will be stopped or the reason
 *  it will not. The reasons are the whole safety story, in order: never an
 *  interactive session, never while it works, never while its shells or
 *  subagents still run (stopping would kill them), never one you pinned, never
 *  one open in a terminal. The clock is the LATEST sign of life — the
 *  transcript's last write, the lane edge, your last prompt. */
export function autoStopPlan(list: Agent[], u: UiState, attached: Set<string>, now = Date.now()) {
  const { min, waiting } = u.autoStop;
  const rows: StopRow[] = [];
  for (const a of list) {
    if (!a.alive || !a.pid) continue;
    const key = a.id || ('sess:' + a.sessionId);
    const idleSince = Math.max(tsOf(a.tmtime), tsOf(a.laneAt), tsOf(a.lastPromptAt)) || null;
    let hold: string | null = null;
    if (a.kind !== 'background' || !a.id || !SHORT_ID.test(a.id)) hold = 'interactive session';
    else if (a.lane === 'working' || a.status === 'busy') hold = 'working';
    else if ((a.shells || 0) > 0) hold = `${a.shells} shell${(a.shells || 0) > 1 ? 's' : ''} running`;
    else if ((a.inflight || 0) - (a.monitors || 0) > 0) hold = 'subagent or task running';
    else if (a.wakeAt && a.wakeAt > now) hold = 'set to wake itself';
    else if (a.lane === 'needs' && !waiting) hold = 'waiting on you';
    else if (a.lane !== 'done' && a.lane !== 'needs') hold = 'not finished';
    else if (u.pinned[key]) hold = 'pinned';
    else if (attached.has(a.id)) hold = 'open in a terminal';
    else if (!idleSince) hold = 'no clock';
    rows.push({
      id: a.id, key, pid: a.pid, name: a.name || a.id || 'session', lane: a.lane, idleSince,
      stopAt: !hold && min > 0 && idleSince ? idleSince + min * 60000 : null,
      hold,
    });
  }
  return { min, waiting, now, rows };
}

export async function autoStopHistory(): Promise<AutoStopEntry[]> {
  if (autoStopRecent) return autoStopRecent;
  try {
    const raw = await fsp.readFile(AUTO_STOP_LOG, 'utf8');
    autoStopRecent = raw.trim().split('\n').slice(-200).map((l) => { try { const e: AutoStopEntry = JSON.parse(l); return e; } catch { return null; } }).filter((e): e is AutoStopEntry => Boolean(e)).reverse();
  } catch { autoStopRecent = []; }
  return autoStopRecent;
}

let autoStopBusy = false;
/** `force` is the panel's "stop them now" — same plan, same holds, no clock. */
export async function autoStopRun({ force = false } = {}) {
  if (autoStopBusy || !CLAUDE_BIN) return { stopped: [] };
  const u = await getUi();
  if (!force && !(u.autoStop.min > 0)) return { stopped: [] };
  autoStopBusy = true;
  const stopped: AutoStopEntry[] = [];
  try {
    await refreshAgents();                     // a decision to stop rests on a fresh pid and status
    const [list, table] = await Promise.all([snapshot(), processTable(0)]);
    const plan = autoStopPlan(list, u, attachedIds(table));
    const due = plan.rows.filter((r) => !r.hold && (force || (r.stopAt && r.stopAt <= Date.now())));
    const history = await autoStopHistory();
    for (const r of due) {
      /* Checked again one by one against the daemon's latest answer: stopping
         the previous agent took seconds, and a reply from the phone may have
         woken this one in the meantime. */
      const live = agentsCache.list.find((x) => x.id === r.id);
      if (!live?.pid || live.status === 'busy' || live.state === 'working' || !r.id || !r.lane || !r.idleSince) continue;
      const bytes = lastAgentBytes(r.pid);
      u.autoStopped[r.key] = { at: Date.now(), lane: r.lane, bytes };
      saveUi();
      const res = await runClaude(['stop', r.id], { timeout: 30000 });
      if (!res.ok) { delete u.autoStopped[r.key]; saveUi(); }
      const entry: AutoStopEntry = {
        at: Date.now(), id: r.id, name: r.name, lane: r.lane, force,
        idleMin: Math.round((Date.now() - r.idleSince) / 60000), bytes, ok: res.ok,
        ...(res.ok ? {} : { error: res.stderr.slice(0, 300) }),
      };
      history.unshift(entry);
      if (history.length > 200) history.length = 200;
      await ensureDataDir();
      fsp.appendFile(AUTO_STOP_LOG, JSON.stringify(entry) + '\n').catch(() => {});
      stopped.push(entry);
    }
    if (due.length) agentsCache.at = 0;
  } catch {} finally { autoStopBusy = false; }
  return { stopped };
}

/* Once a minute, browser or not — an agent that finishes at 2 a.m. should not
   hold its half gigabyte until you open the dashboard. The rule is minutes
   long, so a minute of lateness is noise; the first tick waits a full minute so
   a server restart never stops anything before the lanes have settled. */
export function startAutoStop() {
  setInterval(() => { autoStopRun().catch(() => {}); }, 60000);
}
