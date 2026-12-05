import { execFile } from 'node:child_process';

export const GiB = 1024 ** 3;
const UNIT: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

const run = (cmd: string, args: string[], timeout = 30000) => new Promise<string | null>((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout)));
});

interface SystemMemory {
  at: number; total: number; app: number; wired: number; compressed: number; cached: number; used: number;
  squeezed: number; free: number; swapTotal: number; swapUsed: number; pressure: number;
}
let sysCache: { at: number; data: SystemMemory | null } = { at: 0, data: null };
export async function systemMemory(maxAgeMs = 5000): Promise<SystemMemory | null> {
  if (sysCache.data && Date.now() - sysCache.at < maxAgeMs) return sysCache.data;
  const [vm, sc] = await Promise.all([
    run('/usr/bin/vm_stat', []),
    run('/usr/sbin/sysctl', ['-n', 'hw.memsize', 'vm.swapusage', 'kern.memorystatus_vm_pressure_level']),
  ]);
  if (!vm || !sc) return sysCache.data;
  const page = Number(vm.match(/page size of (\d+) bytes/)?.[1] || 16384);
  const pg = (label: string) => Number(vm.match(new RegExp(label + ':\\s+(\\d+)'))?.[1] || 0) * page;
  const [memsize, swap = '', pressure] = sc.trim().split('\n');
  const swapOf = (k: string) => {
    const m = swap.match(new RegExp(k + ' = ([\\d.]+)([KMG])'));
    return m ? Number(m[1]) * UNIT[m[2]] : 0;
  };
  const total = Number(memsize) || 0;
  const app = Math.max(0, pg('Anonymous pages') - pg('Pages purgeable'));
  const wired = pg('Pages wired down');
  const compressed = pg('Pages occupied by compressor');
  const cached = pg('File-backed pages') + pg('Pages purgeable');
  const used = app + wired + compressed;
  const data = {
    at: Date.now(), total, app, wired, compressed, cached, used,
    squeezed: pg('Pages stored in compressor'),
    free: Math.max(0, total - used - cached),
    swapTotal: swapOf('total'), swapUsed: swapOf('used'),

    pressure: Number(pressure) || 0,
  };
  sysCache = { at: Date.now(), data };
  return data;
}

interface ProcessEntry { pid: number; ppid: number; user: string; rss: number; cmd: string }
let psCache: { at: number; list: ProcessEntry[] | null; inflight: Promise<void> | null } = { at: 0, list: null, inflight: null };
export async function processTable(maxAgeMs = 10000): Promise<ProcessEntry[]> {
  if (psCache.list && Date.now() - psCache.at < maxAgeMs) return psCache.list;
  psCache.inflight ??= run('/bin/ps', ['-axo', 'pid=,ppid=,user=,rss=,command='])
    .then((out) => {
      if (!out) return;
      psCache.list = out.split('\n').map((line): ProcessEntry | null => {
        const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/);
        return m && { pid: +m[1], ppid: +m[2], user: m[3], rss: +m[4] * 1024, cmd: m[5] };
      }).filter((p): p is ProcessEntry => p !== null);
      psCache.at = Date.now();
    })
    .finally(() => { psCache.inflight = null; });
  await psCache.inflight;
  return psCache.list || [];
}

const exe = (cmd: string) => (cmd.split(' ')[0] || '').split('/').pop() ?? '';
const isClaude = (p: ProcessEntry) => exe(p.cmd) === 'claude';

export function attachedIds(table: ProcessEntry[]): Set<string> {
  const out = new Set<string>();
  for (const p of table) {
    if (!isClaude(p)) continue;
    const m = p.cmd.match(/\sattach\s+([0-9a-f]{8})\b/);
    if (m) out.add(m[1]);
  }
  return out;
}

type GroupId = 'agents' | 'tools' | 'chrome' | 'cursor' | 'other' | 'system';
export const GROUPS: { id: GroupId; label: string }[] = [
  { id: 'agents', label: 'Claude agents' },
  { id: 'tools', label: 'Agent tools' },      // shells, tests, MCP servers, dev servers, test browsers
  { id: 'chrome', label: 'Chrome' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'other', label: 'Other apps' },
  { id: 'system', label: 'macOS' },
];
const isChrome = (p: ProcessEntry) => p.cmd.includes('Google Chrome') || p.cmd.includes('Chromium');
const isCursor = (p: ProcessEntry) => p.cmd.includes('/Cursor.app/');
const isDevTool = (p: ProcessEntry) => /^(node|tsx|npm|npx|vite|esbuild|bun|deno)$/.test(exe(p.cmd));
const isSystem = (p: ProcessEntry) => p.pid === 0 || p.user === 'root' || p.user.startsWith('_');

function classify(p: ProcessEntry, byPid: Map<number, ProcessEntry>, selfPid: number): GroupId {
  if (isClaude(p) || p.pid === selfPid) return 'agents';
  let cur: ProcessEntry | undefined = p;
  for (let hop = 0; cur && hop < 64; hop++) {
    if (hop > 0 && isClaude(cur)) return 'tools';
    if (isChrome(cur)) {

      for (let up = byPid.get(cur.ppid), h = 0; up && h < 64; up = byPid.get(up.ppid), h++) {
        if (isClaude(up) || isDevTool(up)) return 'tools';
        if (up.pid <= 1) break;
      }
      return 'chrome';
    }
    if (isCursor(cur)) return 'cursor';
    if (cur.pid <= 1) break;
    cur = byPid.get(cur.ppid);
  }
  for (let up: ProcessEntry | undefined = p, h = 0; up && h < 64; up = byPid.get(up.ppid), h++) {
    if (isDevTool(up)) return 'tools';
    if (up.pid <= 1) break;
  }
  return isSystem(p) ? 'system' : 'other';
}

function prettyName(p: ProcessEntry, agentName: string | null | undefined) {
  if (agentName) return agentName;
  const c = p.cmd;
  if (isClaude(p)) {
    if (/\sdaemon\b/.test(c)) return 'Claude daemon';
    if (/bg-pty-host/.test(c)) return 'Claude terminal host';
    if (/\sattach\s/.test(c)) return 'claude attach';
    if (/bg-spare/.test(c)) return 'Claude (warm spare)';
    return 'claude';
  }
  const helper = c.match(/Google Chrome Helper(?: \(([^)]+)\))?/);
  if (helper) return `Chrome ${helper[1] || 'helper'}`;

  if (isDevTool(p)) {
    const scripts = c.split(/\s+/).filter((t) => /\.(m?ts|m?js|cjs|py)$/.test(t) && !t.includes('node_modules'));
    if (scripts.length) return scripts.at(-1)!.split('/').pop() ?? '';
  }
  const app = c.match(/\/([^/]+)\.app\/Contents\/MacOS\/([^/]+?)(?:\s|$)/);
  if (app) return app[1].startsWith(app[2]) ? app[1] : `${app[1]} · ${app[2]}`;
  return exe(c) || String(p.pid);
}

interface AgentRef { pid: number | null; id?: string | null; name?: string | null }
interface GroupAcc { id: GroupId; label: string; bytes: number; procs: number; names: Map<string, number> }
interface GroupSample { id: GroupId; label: string; bytes: number; procs: number; top: { name: string; bytes: number }[] }
interface ProcessSample { at: number; ms: number; footprint: boolean; total: number; groups: GroupSample[]; agentBytes: Record<number, number> }
let procCache: { at: number; ms: number; data: ProcessSample | null; inflight: Promise<void> | null } = { at: 0, ms: 0, data: null, inflight: null };

export function processMemory({ agents = [], selfPid = 0, maxAgeMs = 20000 }: { agents?: AgentRef[]; selfPid?: number; maxAgeMs?: number } = {}) {
  const stale = !procCache.data || Date.now() - procCache.at > maxAgeMs;
  if (stale && !procCache.inflight) {
    procCache.inflight = sampleProcesses(agents, selfPid)
      .then((data) => { if (data) procCache = { ...procCache, at: Date.now(), data }; })
      .catch(() => {})
      .finally(() => { procCache.inflight = null; });
  }
  return procCache.data ? { ...procCache.data, sampling: Boolean(procCache.inflight) } : null;
}

export function lastAgentBytes(pid: number, maxAgeMs = 10 * 60000): number | null {
  if (!procCache.data || Date.now() - procCache.at > maxAgeMs) return null;
  return procCache.data.agentBytes[pid] ?? null;
}

async function sampleProcesses(agents: AgentRef[], selfPid: number): Promise<ProcessSample | null> {
  const t0 = Date.now();
  const [topOut, table] = await Promise.all([
    run('/usr/bin/top', ['-l', '1', '-stats', 'pid,mem', '-o', 'mem'], 60000),
    processTable(0),
  ]);
  if (!table.length) return null;

  const foot = new Map<number, number>();
  if (topOut) {
    let on = false;
    for (const line of topOut.split('\n')) {
      if (/^PID\s+MEM/.test(line)) { on = true; continue; }
      if (!on) continue;
      const m = line.match(/^(\d+)\*?\s+([\d.]+)([BKMGT])/);
      if (m) foot.set(+m[1], Number(m[2]) * UNIT[m[3]]);
    }
  }

  const bytesOf = (p: ProcessEntry) => foot.get(p.pid) ?? p.rss;

  const byPid = new Map<number, ProcessEntry>(table.map((p) => [p.pid, p]));
  const kids = new Map<number, ProcessEntry[]>();
  for (const p of table) {
    if (!kids.has(p.ppid)) kids.set(p.ppid, []);
    kids.get(p.ppid)!.push(p);
  }
  const agentName = new Map<number | null, string | null>(agents.filter((a) => a.pid).map((a) => [a.pid, a.name || a.id || null]));

  const groups = Object.fromEntries<GroupAcc>(GROUPS.map((g) => [g.id, { ...g, bytes: 0, procs: 0, names: new Map<string, number>() }]));
  let total = 0;
  for (const p of table) {
    const b = bytesOf(p);
    const g = groups[classify(p, byPid, selfPid)];
    g.bytes += b; g.procs++; total += b;
    const n = prettyName(p, agentName.get(p.pid));
    g.names.set(n, (g.names.get(n) || 0) + b);
  }

  const agentBytes: Record<number, number> = {};
  for (const a of agents) {
    if (a.pid === null) continue;
    const root = byPid.get(a.pid);
    if (!root) continue;
    let sum = 0;
    const host = byPid.get(root.ppid);
    if (host && /bg-pty-host/.test(host.cmd)) sum += bytesOf(host);
    const stack = [root];
    const seen = new Set<number>();
    while (stack.length) {
      const p = stack.pop()!;
      if (seen.has(p.pid)) continue;
      seen.add(p.pid);
      sum += bytesOf(p);
      for (const k of kids.get(p.pid) || []) stack.push(k);
    }
    agentBytes[a.pid] = sum;
  }

  return {
    at: Date.now(),
    ms: Date.now() - t0,
    footprint: foot.size > 0,        // false = `top` failed and every number is RSS
    total,
    groups: GROUPS.map(({ id }) => {
      const g = groups[id];
      const top = [...g.names].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([name, bytes]) => ({ name, bytes }));
      return { id, label: g.label, bytes: g.bytes, procs: g.procs, top };
    }),
    agentBytes,
  };
}
