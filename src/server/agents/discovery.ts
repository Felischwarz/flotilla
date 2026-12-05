import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Agent } from '../../shared/agent.ts';
import type { ClaudeCli } from '../infra/claude.ts';

interface RawJobState {
  state?: string;
  tempo?: string;
  detail?: string;
  intent?: string;
  sessionId?: string;
  cwd?: string;
  template?: string;
  fan?: { kind?: string; doneAt?: unknown }[];
  inFlight?: { tasks?: unknown; drainableMonitors?: unknown; wake?: { at?: unknown } };
  createdAt?: string;
  updatedAt?: string;
  output?: unknown;
  respawnFlags?: unknown[];
}

export interface JobRecord {
  id: string;
  state: string | null;
  tempo: string | null;
  detail: string | null;
  intent: string | null;
  sessionId: string | null;
  cwd: string | null;
  template: string | null;
  shells: number;
  inflight: number;
  monitors: number;
  wakeAt: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  output: unknown;
  onBedrock: boolean;
}

export interface LiveAgent {
  id?: string;
  sessionId?: string;
  state?: string;
  pid?: number;
  status?: string;
  waitingFor?: string;
  name?: string;
  cwd?: string;
  kind?: string;
  startedAt?: number;
}

export function mergeAndRankAgents(jobs: JobRecord[], live: LiveAgent[]): Agent[] {
  const byId = new Map<string, Agent>();
  const bySession = new Map<string, Agent>();

  for (const j of jobs) {
    const rec: Agent = {
      ...j,
      kind: 'background',
      pid: null,
      processStatus: null,
      waitingFor: null,
      name: null,
      alive: false,
      stateLive: false,
    };
    byId.set(j.id, rec);
    if (j.sessionId) bySession.set(j.sessionId, rec);
  }

  for (const s of live) {
    const key = s.id || null;
    let rec = key ? byId.get(key) : undefined;
    if (!rec && s.sessionId) rec = bySession.get(s.sessionId);
    if (!rec) {
      rec = {
        id: s.id || null,
        sessionId: s.sessionId || null,
        state: s.state ?? null,
        stateLive: Boolean(s.state),
        tempo: null,
        detail: null,
        intent: null,
        cwd: s.cwd ?? null,
        template: null,
        createdAt: s.startedAt ? new Date(s.startedAt).toISOString() : null,
        updatedAt: null,
        output: null,
        kind: s.kind || 'interactive',
        pid: null,
        processStatus: null,
        waitingFor: null,
        name: null,
        alive: false,
      };
      byId.set(rec.id || `sess:${rec.sessionId || Math.random()}`, rec);
    }
    rec.kind = s.kind || rec.kind;
    rec.pid = s.pid ?? null;
    rec.processStatus = s.status ?? null;
    rec.waitingFor = s.waitingFor ?? null;
    rec.name = s.name ?? rec.name;
    rec.alive = Boolean(s.pid);
    if (s.state) {
      rec.state = s.state;
      rec.stateLive = true;
    }
    if (s.sessionId) rec.sessionId = s.sessionId;
    if (s.cwd) rec.cwd = s.cwd;
    if (s.startedAt) rec.startedAt = s.startedAt;
  }

  const list = [...byId.values()];
  const rank = (a: Agent) => {
    if (a.waitingFor || a.processStatus === 'waiting') return 0;
    if (a.stateLive && a.state === 'blocked' && a.alive) return 0;
    if (a.state === 'working' && a.tempo === 'active') return 1;
    if (a.alive && a.state === 'working') return 2;
    if (a.state === 'failed') return 3;
    if (a.state === 'done') return 4;
    return 5;
  };

  list.sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d) return d;
    const ta = Date.parse(a.updatedAt || a.createdAt || '') || a.startedAt || 0;
    const tb = Date.parse(b.updatedAt || b.createdAt || '') || b.startedAt || 0;
    return tb - ta;
  });
  return list;
}

export class AgentDiscovery {
  private readonly jobsDir: string;
  private readonly claude: ClaudeCli;
  private readonly jobCache = new Map<string, { mtime: number; size: number; rec: JobRecord }>();
  private liveCache: { at: number; list: LiveAgent[] } = { at: 0, list: [] };
  private refreshInFlight: Promise<void> | null = null;

  constructor(jobsDir: string, claude: ClaudeCli) {
    this.jobsDir = jobsDir;
    this.claude = claude;
  }

  invalidate(): void {
    this.liveCache.at = 0;
  }

  refreshLive(): Promise<void> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = this.claude
      .run(['agents', '--json', '--all'], { timeout: 25000 })
      .then((r) => {
        if (r.ok) {
          try {
            const list = JSON.parse(r.stdout) as LiveAgent[];
            if (Array.isArray(list)) this.liveCache = { at: Date.now(), list };
          } catch {}
        } else {
          this.liveCache.at = Date.now();
        }
      })
      .catch(() => {})
      .finally(() => {
        this.refreshInFlight = null;
      });
    return this.refreshInFlight;
  }

  async discover(): Promise<Agent[]> {
    const [jobs, live] = await Promise.all([this.readJobStates(), this.readLiveAgents()]);
    return mergeAndRankAgents(jobs, live);
  }

  private async readLiveAgents(maxAgeMs = 4000): Promise<LiveAgent[]> {
    if (Date.now() - this.liveCache.at < maxAgeMs) return this.liveCache.list;
    const pending = this.refreshLive();
    if (this.liveCache.at) return this.liveCache.list;
    await pending;
    return this.liveCache.list;
  }

  private async readJobStates(): Promise<JobRecord[]> {
    let entries;
    try {
      entries = await fsp.readdir(this.jobsDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const out: JobRecord[] = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const file = path.join(this.jobsDir, e.name, 'state.json');
      try {
        const st = await fsp.stat(file);
        const hit = this.jobCache.get(e.name);
        if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) {
          out.push(hit.rec);
          continue;
        }
        const d = JSON.parse(await fsp.readFile(file, 'utf8')) as RawJobState;
        const rec: JobRecord = {
          id: e.name,
          state: d.state ?? null,
          tempo: d.tempo ?? null,
          detail: d.detail ?? null,
          intent: d.intent ?? null,
          sessionId: d.sessionId ?? null,
          cwd: d.cwd ?? null,
          template: d.template ?? null,
          shells: Array.isArray(d.fan) ? d.fan.filter((f) => f?.kind === 'shell' && !f.doneAt).length : 0,
          inflight: Number(d.inFlight?.tasks) || 0,
          monitors: Number(d.inFlight?.drainableMonitors) || 0,
          wakeAt: Number(d.inFlight?.wake?.at) || null,
          createdAt: d.createdAt ?? null,
          updatedAt: d.updatedAt ?? null,
          output: d.output ?? null,
          onBedrock:
            Array.isArray(d.respawnFlags) &&
            d.respawnFlags.some((f) => /(^|\/)bedrock-[^/]*\.settings\.json$/.test(String(f))),
        };
        this.jobCache.set(e.name, { mtime: st.mtimeMs, size: st.size, rec });
        out.push(rec);
      } catch {}
    }
    return out;
  }
}
