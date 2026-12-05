import fsp from 'node:fs/promises';
import path from 'node:path';
import { processTable, attachedIds, lastAgentBytes } from './memory.ts';
import { DATA_DIR } from './config.ts';
import { SHORT_ID, CLAUDE_BIN, runClaude } from './claude.ts';
import { refreshAgents, snapshot, agentsCache } from './agents.ts';
import { ensureDataDir } from './store.ts';
import { getUi, saveUi } from './ui-state.ts';
import type { Agent, AgentStatus } from '../shared/types.ts';
import type { UiState } from './types.ts';

interface AutoStopEntry { at: number; id: string; name: string; status: AgentStatus; force: boolean; idleMin: number; bytes: number | null; ok: boolean; error?: string }
interface StopRow { id: string | null; key: string; pid: number; name: string; status: AgentStatus | undefined; idleSince: number | null; stopAt: number | null; hold: string | null }

const AUTO_STOP_LOG = path.join(DATA_DIR, 'auto-stop.log');
let autoStopRecent: AutoStopEntry[] | null = null;

const tsOf = (v: number | string | null | undefined) => (typeof v === 'number' ? v : (Date.parse(v || '') || 0));

export function autoStopPlan(list: Agent[], u: UiState, attached: Set<string>, now = Date.now()) {
  const { min, waiting } = u.autoStop;
  const rows: StopRow[] = [];
  for (const a of list) {
    if (!a.alive || !a.pid) continue;
    const key = a.id || ('sess:' + a.sessionId);
    const idleSince = Math.max(tsOf(a.tmtime), tsOf(a.statusAt), tsOf(a.lastPromptAt)) || null;
    let hold: string | null = null;
    if (a.kind !== 'background' || !a.id || !SHORT_ID.test(a.id)) hold = 'interactive session';
    else if (a.status === 'working' || a.processStatus === 'busy') hold = 'working';
    else if ((a.shells || 0) > 0) hold = `${a.shells} shell${(a.shells || 0) > 1 ? 's' : ''} running`;
    else if ((a.inflight || 0) - (a.monitors || 0) > 0) hold = 'subagent or task running';
    else if (a.wakeAt && a.wakeAt > now) hold = 'set to wake itself';
    else if (a.status === 'needs' && !waiting) hold = 'waiting on you';
    else if (a.status !== 'done' && a.status !== 'needs') hold = 'not finished';
    else if (u.pinned[key]) hold = 'pinned';
    else if (attached.has(a.id)) hold = 'open in a terminal';
    else if (!idleSince) hold = 'no clock';
    rows.push({
      id: a.id, key, pid: a.pid, name: a.name || a.id || 'session', status: a.status, idleSince,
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

export async function autoStopRun({ force = false } = {}) {
  if (autoStopBusy || !CLAUDE_BIN) return { stopped: [] };
  const u = await getUi();
  if (!force && !(u.autoStop.min > 0)) return { stopped: [] };
  autoStopBusy = true;
  const stopped: AutoStopEntry[] = [];
  try {
    await refreshAgents();
    const [list, table] = await Promise.all([snapshot(), processTable(0)]);
    const plan = autoStopPlan(list, u, attachedIds(table));
    const due = plan.rows.filter((r) => !r.hold && (force || (r.stopAt && r.stopAt <= Date.now())));
    const history = await autoStopHistory();
    for (const r of due) {

      const live = agentsCache.list.find((x) => x.id === r.id);
      if (!live?.pid || live.status === 'busy' || live.state === 'working' || !r.id || !r.status || !r.idleSince) continue;
      const bytes = lastAgentBytes(r.pid);
      u.autoStopped[r.key] = { at: Date.now(), status: r.status, bytes };
      saveUi();
      const res = await runClaude(['stop', r.id], { timeout: 30000 });
      if (!res.ok) { delete u.autoStopped[r.key]; saveUi(); }
      const entry: AutoStopEntry = {
        at: Date.now(), id: r.id, name: r.name, status: r.status, force,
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

export function startAutoStop() {
  setInterval(() => { autoStopRun().catch(() => {}); }, 60000);
}
