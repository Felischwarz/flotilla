import type { Dirent } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HOME, CLAUDE_DIR, DATA_DIR, PROJECTS_DIR } from './config.ts';
import { readTail } from './transcript.ts';
import { readJson, writeJsonAtomic } from './store.ts';
import { devServers } from './dev-servers.ts';

interface BaselineFile { path: string; why: string; bytes: number }
interface TranscriptLine {
  cwd?: string;
  timestamp?: string;
  message?: { model?: string; usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
}
interface SessionRec { id: string; model: string | null; ctx: number; at: string | null; mtime: number; live: boolean }
interface ProjectRec { cwd: string; sessions: SessionRec[] }
interface ProjectOut {
  cwd: string;
  name: string;
  baselineBytes: number;
  baselineTok: number;
  baselineFrac: number;
  light: 'red' | 'amber' | 'green';
  weekAgo: number | null;
  monthAgo: number | null;
  growWeek: number | null;
  history: [string, number][];
  window: number;
  files: BaselineFile[];
  sessions: (SessionRec & { window: number; frac: number })[];
  liveCount: number;
}
type CtxHistory = Record<string, Record<string, number>>;
interface ContextReport {
  projects: ProjectOut[];
  windows: Record<string, number>;
  servers: Awaited<ReturnType<typeof devServers>>;
  summary: { liveAgents: number; boilerplate: number; worstLight: 'red' | 'amber' | 'green'; worstProject: string | null; worstTok: number };
  builtAt: number;
}

const CTX_TIERS = [200_000, 1_000_000];
const CTX_FALLBACK = 200_000;

function ctxTierFor(observed: number) {
  for (const t of CTX_TIERS) if (observed <= t * 1.02) return t;
  return CTX_TIERS[CTX_TIERS.length - 1];
}

async function readBaselineFiles(cwd: string) {
  const files: BaselineFile[] = [];
  const seen = new Set();

  async function add(file: string, why: string, depth = 0) {
    const abs = path.resolve(file);
    if (seen.has(abs) || depth > 4) return;
    seen.add(abs);
    let text;
    try { text = await fsp.readFile(abs, 'utf8'); } catch { return; }

    const injected = text.replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*$/gm, '');
    files.push({ path: abs, why, bytes: Buffer.byteLength(injected, 'utf8') });
    for (const line of injected.split('\n')) {
      const m = /^@(\S+)/.exec(line.trim());
      if (!m) continue;
      let p = m[1];
      if (p.startsWith('~/')) p = path.join(HOME, p.slice(2));
      await add(path.isAbsolute(p) ? p : path.join(path.dirname(abs), p), 'imported by ' + path.basename(abs), depth + 1);
    }
  }

  await add(path.join(CLAUDE_DIR, 'CLAUDE.md'), 'global, every project');
  for (const f of await unconditionalRules(path.join(CLAUDE_DIR, 'rules'))) await add(f, 'global rule');

  if (cwd) {
    const chain = [];
    for (let p = path.resolve(cwd); p && p !== path.dirname(p); p = path.dirname(p)) chain.unshift(p);
    for (const dir of chain) {
      const leaf = dir === path.resolve(cwd);
      const why = leaf ? 'project root' : `inherited from ${path.basename(dir)}/`;
      await add(path.join(dir, 'CLAUDE.md'), why);
      await add(path.join(dir, '.claude', 'CLAUDE.md'), why);
      await add(path.join(dir, 'CLAUDE.local.md'), why + ', local');
      for (const f of await unconditionalRules(path.join(dir, '.claude', 'rules'))) await add(f, 'rule');
    }
  }
  return files;
}

async function unconditionalRules(dir: string) {
  let names = [];
  try { names = await fsp.readdir(dir, { recursive: true }); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!String(n).endsWith('.md')) continue;
    const p = path.join(dir, String(n));
    try {
      const head = (await fsp.readFile(p, 'utf8')).slice(0, 400);
      if (/^---[\s\S]*?\bpaths:/.test(head)) continue;
      out.push(p);
    } catch {}
  }
  return out;
}

const CTX_HISTORY_FILE = path.join(DATA_DIR, 'context-history.json');
let ctxHistory: CtxHistory | null = null;

async function recordBaseline(cwd: string, tok: number) {
  if (!ctxHistory) ctxHistory = await readJson<CtxHistory | null>(CTX_HISTORY_FILE, null) || {};
  const day = new Date().toISOString().slice(0, 10);
  const byDay = (ctxHistory[cwd] ||= {});
  if (byDay[day] === tok) return;
  byDay[day] = tok;

  const days = Object.keys(byDay).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 120))) delete byDay[d];
  writeJsonAtomic(CTX_HISTORY_FILE, ctxHistory).catch(() => {});
}

function baselineBack(cwd: string, days: number) {
  const byDay = ctxHistory?.[cwd];
  if (!byDay) return null;
  const cut = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const earlier = Object.keys(byDay).filter((d) => d <= cut).sort();
  return earlier.length ? byDay[earlier[earlier.length - 1]] : null;
}

function baselineLight(tok: number, weekAgo: number | null): 'red' | 'amber' | 'green' {
  const grow = weekAgo ? (tok - weekAgo) / weekAgo : 0;
  if (tok > 50_000 || grow > 0.25) return 'red';
  if (tok > 25_000 || grow > 0.10) return 'amber';
  return 'green';
}

let ctxCache: ContextReport | null = null;
let ctxAt = 0;

export async function contextReport() {
  if (ctxCache && Date.now() - ctxAt < 4000) return ctxCache;

  const projects = new Map<string, ProjectRec>();
  const modelMax = new Map<string, number>();
  let dirs: Dirent[] = [];
  try { dirs = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true }); } catch { dirs = []; }

  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const dpath = path.join(PROJECTS_DIR, dir.name);
    let names = [];
    try { names = await fsp.readdir(dpath); } catch { continue; }

    const stats = [];
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      try { stats.push({ p: path.join(dpath, n), m: (await fsp.stat(path.join(dpath, n))).mtimeMs }); } catch {}
    }
    stats.sort((a, b) => b.m - a.m);

    for (const s of stats.slice(0, 6)) {
      if (Date.now() - s.m > 14 * 86400000) continue;
      let text = '';
      try { text = (await readTail(s.p, 512 * 1024)).text; } catch { continue; }

      let cwd: string | null = null, model: string | null = null, ctx = 0, at: string | null = null;
      for (const line of text.split('\n')) {
        if (!line) continue;
        let d: TranscriptLine; try { d = JSON.parse(line); } catch { continue; }
        if (d.cwd) cwd = d.cwd;
        const u = d.message?.usage;
        if (!u) continue;
        const t = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        if (!t) continue;
        ctx = t;
        model = d.message?.model || model;
        at = d.timestamp || at;
        if (model) modelMax.set(model, Math.max(modelMax.get(model) || 0, t));
      }
      if (!cwd || !ctx) continue;
      const rec = projects.get(cwd) || { cwd, sessions: [] };
      rec.sessions.push({
        id: path.basename(s.p, '.jsonl'), model, ctx, at,
        mtime: s.m, live: Date.now() - s.m < 120000,
      });
      projects.set(cwd, rec);
    }
  }

  const windows: Record<string, number> = {};
  const windowOf = (model: string | null | undefined) => (model && windows[model]) || CTX_FALLBACK;
  for (const [m, obs] of modelMax) windows[m] = ctxTierFor(obs);

  const out: ProjectOut[] = [];
  for (const rec of projects.values()) {
    const files = await readBaselineFiles(rec.cwd);

    const memIdx = await findMemoryIndex(rec.cwd);
    if (memIdx) {
      try {
        const raw = await fsp.readFile(memIdx, 'utf8');
        const loaded = raw.split('\n').slice(0, 200).join('\n').slice(0, 25_600);
        files.push({
          path: memIdx,
          why: raw.length > loaded.length ? 'memory index (truncated at the 200-line / 25 KB limit)' : 'memory index',
          bytes: Buffer.byteLength(loaded, 'utf8'),
        });
      } catch {}
    }

    const baselineBytes = files.reduce((s, f) => s + f.bytes, 0);
    const baselineTok = Math.round(baselineBytes / 4);
    rec.sessions.sort((a, b) => b.mtime - a.mtime);
    const win = windowOf(rec.sessions[0]?.model);

    await recordBaseline(rec.cwd, baselineTok);
    const weekAgo = baselineBack(rec.cwd, 7);
    const monthAgo = baselineBack(rec.cwd, 30);

    out.push({
      cwd: rec.cwd,
      name: path.basename(rec.cwd),
      baselineBytes,
      baselineTok,
      baselineFrac: baselineTok / win,
      light: baselineLight(baselineTok, weekAgo),
      weekAgo,
      monthAgo,
      growWeek: weekAgo ? (baselineTok - weekAgo) / weekAgo : null,
      history: Object.entries(ctxHistory?.[rec.cwd] || {}).sort().slice(-30),
      window: win,
      files: files.sort((a, b) => b.bytes - a.bytes),
      sessions: rec.sessions.map((s) => ({
        ...s,
        window: windowOf(s.model),
        frac: s.ctx / windowOf(s.model),
      })),
      liveCount: rec.sessions.filter((s) => s.live).length,
    });
  }

  out.sort((a, b) => (b.liveCount - a.liveCount) || (b.baselineTok - a.baselineTok));

  const liveAgents = out.reduce((s, p) => s + p.liveCount, 0);
  const boilerplate = out.reduce((s, p) => s + p.liveCount * p.baselineTok, 0);
  const worst = out.reduce<ProjectOut | null>((a, b) => (a && a.baselineTok >= b.baselineTok ? a : b), null);

  ctxCache = {
    projects: out,
    windows,
    servers: await devServers(),
    summary: {
      liveAgents,
      boilerplate,
      worstLight: out.some((p) => p.light === 'red') ? 'red'
        : out.some((p) => p.light === 'amber') ? 'amber' : 'green',
      worstProject: worst ? worst.name : null,
      worstTok: worst ? worst.baselineTok : 0,
    },
    builtAt: Date.now(),
  };
  ctxAt = Date.now();
  return ctxCache;
}

function encodeProjectDir(cwd: string) {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

async function findMemoryIndex(cwd: string) {
  const dirs = [];
  for (let p = path.resolve(cwd); p && p !== path.dirname(p); p = path.dirname(p)) {
    dirs.push(p);
    try { await fsp.stat(path.join(p, '.git')); break; } catch {}
  }

  for (const d of [dirs[dirs.length - 1], dirs[0]]) {
    if (!d) continue;
    const f = path.join(PROJECTS_DIR, encodeProjectDir(d), 'memory', 'MEMORY.md');
    try { await fsp.stat(f); return f; } catch {}
  }
  return null;
}
