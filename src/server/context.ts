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

// ---------------------------------------------------------------------------
// CONTEXT BUDGET
//
// The question this answers: *how much of the window is gone before an agent
// has read a single line of code, and is it still growing?*
//
// Two costs, and they are NOT the same thing:
//
//   BASELINE  — what CLAUDE.md pulls into EVERY session of a project via its
//               `@`-imports, plus the global CLAUDE.md and that project's
//               memory index. Fully knowable from disk. This is the number that
//               creeps: a doc grows by a paragraph a day and nobody sees it,
//               because the cost is paid by every agent, silently, forever.
//               Measured 2026-07-31 in one repo: an imported notes file had
//               reached 446 KB ≈ 111k tokens and had doubled in three days.
//
//   LIVE      — what a running session is ACTUALLY carrying right now, read
//               from the last assistant message's usage. This is not an
//               estimate; it is the number the API was billed for.
//
// WHY THE WINDOW SIZE IS OBSERVED, NOT ASSUMED: the same reason usageReport()
// gives for not faking a quota — the real limit is not readable from this
// machine. So it is derived from the user's own transcripts: the largest
// context each model has ever carried here, rounded up to the nearest tier.
// Measured 2026-08-03: opus-5 / opus-4-8 / fable-5 reached
// ~999.9k, sonnet-4-6 topped out at ~166k before compacting. A model nobody has
// pushed yet falls back to the conservative tier rather than inventing a limit.
// ---------------------------------------------------------------------------

const CTX_TIERS = [200_000, 1_000_000];
const CTX_FALLBACK = 200_000;

/** Round an observed high-water mark up to the nearest real window tier. */
function ctxTierFor(observed: number) {
  for (const t of CTX_TIERS) if (observed <= t * 1.02) return t;
  return CTX_TIERS[CTX_TIERS.length - 1];
}

/**
 * Resolve every CLAUDE.md that a session in `cwd` actually loads.
 *
 * THE PART THAT IS EASY TO GET WRONG — and this function did, until 2026-08-03:
 * it is NOT just `<cwd>/CLAUDE.md`. Claude Code walks UP the directory tree from
 * the working directory and loads every CLAUDE.md and CLAUDE.local.md it finds
 * on the way. Running in `repo/packages/app` therefore still loads `repo/CLAUDE.md`
 * with all of its imports. Measuring only the leaf reported a subdirectory as
 * 584 tokens when it really carries 29k — the panel said "cheap" about the most
 * expensive thing on the machine.
 *
 * The other trap is the `@`-import: it costs every session forever and reads
 * like a link in review. Imports are followed the way Claude Code follows them —
 * recursively, relative to the file that names them, max four hops.
 */
async function readBaselineFiles(cwd: string) {
  const files: BaselineFile[] = [];
  const seen = new Set();

  async function add(file: string, why: string, depth = 0) {
    const abs = path.resolve(file);
    if (seen.has(abs) || depth > 4) return;
    seen.add(abs);
    let text;
    try { text = await fsp.readFile(abs, 'utf8'); } catch { return; }
    // Block-level HTML comments are stripped before injection, so they cost
    // nothing — counting them would overstate the bill.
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

  // User scope first, then the directory chain from the filesystem root down to
  // cwd — the same order Claude Code concatenates them in.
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

/**
 * `.claude/rules/*.md` load at launch — EXCEPT those with a `paths:` frontmatter,
 * which only load when Claude touches a matching file. That distinction is the
 * cheapest lever there is for a big always-loaded file, so the panel must not
 * bill a path-scoped rule as if it were permanent.
 */
async function unconditionalRules(dir: string) {
  let names = [];
  try { names = await fsp.readdir(dir, { recursive: true }); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!String(n).endsWith('.md')) continue;
    const p = path.join(dir, String(n));
    try {
      const head = (await fsp.readFile(p, 'utf8')).slice(0, 400);
      if (/^---[\s\S]*?\bpaths:/.test(head)) continue; // conditional → not always loaded
      out.push(p);
    } catch {}
  }
  return out;
}

/**
 * Daily baseline history — the whole point of the panel.
 *
 * A single measurement cannot tell you the thing that actually hurts. "29k
 * tokens" reads as fine; "29k, and it was 18k on Monday" is the alarm. The
 * failure mode being watched for is not a big number, it is a number that grows
 * a paragraph a day because every agent that finishes a task wants to write
 * down what it learned, and the always-loaded file is the first place it looks.
 *
 * One entry per project per day: this file must stay small enough that nobody
 * ever has to prune it.
 */
const CTX_HISTORY_FILE = path.join(DATA_DIR, 'context-history.json');
let ctxHistory: CtxHistory | null = null;

async function recordBaseline(cwd: string, tok: number) {
  if (!ctxHistory) ctxHistory = await readJson<CtxHistory | null>(CTX_HISTORY_FILE, null) || {};
  const day = new Date().toISOString().slice(0, 10);
  const byDay = (ctxHistory[cwd] ||= {});
  if (byDay[day] === tok) return;
  byDay[day] = tok;
  // Keep it bounded without a pruning job: 120 days is plenty of trend.
  const days = Object.keys(byDay).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 120))) delete byDay[d];
  writeJsonAtomic(CTX_HISTORY_FILE, ctxHistory).catch(() => {});
}

/** Baseline N days ago (the closest earlier sample), or null if never seen. */
function baselineBack(cwd: string, days: number) {
  const byDay = ctxHistory?.[cwd];
  if (!byDay) return null;
  const cut = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const earlier = Object.keys(byDay).filter((d) => d <= cut).sort();
  return earlier.length ? byDay[earlier[earlier.length - 1]] : null;
}

/**
 * The traffic light for the baseline is deliberately NOT "percent of window".
 *
 * With a 1M window a 29k baseline is 3% and every project would glow green
 * forever — while still costing 29k tokens on every single session of every
 * single agent, which is the actual bill. So the light reads the two things
 * that a human would call "bloated": how big it is in absolute terms, and
 * whether it is still climbing.
 */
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

  // 1. Walk each project's newest transcripts for cwd, model and live context.
  const projects = new Map<string, ProjectRec>(); // cwd -> { sessions: [] }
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

    // Only the recently touched ones — an archive of 200 old sessions is not a
    // budget question, and reading all of them would make this route expensive.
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

  // 2. Window per model, observed rather than assumed.
  const windows: Record<string, number> = {};
  const windowOf = (model: string | null | undefined) => (model && windows[model]) || CTX_FALLBACK;
  for (const [m, obs] of modelMax) windows[m] = ctxTierFor(obs);

  // 3. Baseline per project.
  const out: ProjectOut[] = [];
  for (const rec of projects.values()) {
    const files = await readBaselineFiles(rec.cwd);
    // Auto memory hangs off the GIT REPO, not the cwd: all subdirectories and
    // worktrees of one repo share a single memory directory. And only the first
    // 200 lines / 25 KB of MEMORY.md are loaded — billing the whole file would
    // overstate a long index and hide the fact that the rest never arrives.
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

  // What concurrency actually costs. Every agent on a repo pays that repo's
  // baseline in full — the files are re-sent per session, they are not shared
  // between them. Eight agents on a 29k baseline is 232k tokens of identical
  // boilerplate in flight, and that is the honest token line for "many agents
  // at once", separate from the dev servers below (which cost CPU, not tokens).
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

/** Claude Code's own encoding: every non-alphanumeric run becomes a dash. */
function encodeProjectDir(cwd: string) {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * The memory index for a working directory.
 *
 * Keyed by the git repository, so `repo/packages/app` and `repo` share one. Falls
 * back to the cwd's own directory for work outside a repo — which is exactly
 * what Claude Code does.
 */
async function findMemoryIndex(cwd: string) {
  const dirs = [];
  for (let p = path.resolve(cwd); p && p !== path.dirname(p); p = path.dirname(p)) {
    dirs.push(p);
    try { await fsp.stat(path.join(p, '.git')); break; } catch {}
  }
  // Nearest match wins: the repo root if we found one, else the cwd itself.
  for (const d of [dirs[dirs.length - 1], dirs[0]]) {
    if (!d) continue;
    const f = path.join(PROJECTS_DIR, encodeProjectDir(d), 'memory', 'MEMORY.md');
    try { await fsp.stat(f); return f; } catch {}
  }
  return null;
}
