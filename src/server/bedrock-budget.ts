import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { notifyPlain } from './push.ts';
import { BUDGET_DEFAULTS, scanCost, stepsCrossed } from './budget.ts';
import { DATA_DIR } from './config.ts';
import { CLAUDE_BIN, SHORT_ID, runClaude } from './claude.ts';
import { snapshot, agentsCache } from './agents.ts';
import { findTranscript, readFrom } from './transcript.ts';
import { readJson, writeJsonAtomic } from './store.ts';
import { RUN_DIR, runtimeKey } from './runtime-keys.ts';
import type { Agent, BudgetSummary } from '../shared/types.ts';

type BudgetView = BudgetSummary & { alertStepPct: number; priceMultiplier: number; at: number };
interface FileRecord { offset: number; cost: number }
interface BudgetState { files: Record<string, FileRecord>; notifiedPct: number; exhaustedAt: number | null }
interface RunSettings { env?: Record<string, string> }

const BUDGET_FILE = path.join(DATA_DIR, 'bedrock-budget.json');
const BUDGET_STATE_FILE = path.join(DATA_DIR, 'bedrock-budget-state.json');
export const BUDGET_TICK = 30000;
const DEAD_TOKEN = 'BUDGET-EXHAUSTED-flotilla';

let budgetState: BudgetState | null = null;
export let budgetView: BudgetView | null = null;
let budgetRun: Promise<BudgetView> | null = null;

async function budgetConfig() {
  const cfg: Record<string, number> = { ...BUDGET_DEFAULTS, ...(await readJson<Record<string, number> | null>(BUDGET_FILE, {}) || {}) };
  for (const k of Object.keys(BUDGET_DEFAULTS)) cfg[k] = Math.max(0, Number(cfg[k]) || 0);
  if (!cfg.priceMultiplier) cfg.priceMultiplier = 1;
  return cfg;
}

async function bedrockTranscripts(state: BudgetState, list: Agent[]) {
  const out = new Set(Object.keys(state.files));
  for (const a of list) {
    if (a.runtime !== 'bedrock' || !a.sessionId) continue;
    const main = await findTranscript(a.sessionId);
    if (!main) continue;
    out.add(main);
    const subDir = path.join(main.slice(0, -'.jsonl'.length), 'subagents');
    try {
      for (const f of await fsp.readdir(subDir)) if (f.endsWith('.jsonl')) out.add(path.join(subDir, f));
    } catch {}
  }
  return [...out];
}

async function budgetAlert(title: string, message: string, priority: number) {
  console.log(`  BUDGET      ${title} — ${message}`);
  execFile('osascript', ['-e', `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)} sound name "Glass"`], () => {});
  notifyPlain(title, message, { priority }).catch(() => {});
}

async function setBedrockRunToken(token: string) {
  let names = [];
  try { names = (await fsp.readdir(RUN_DIR)).filter((n) => /^bedrock-.*\.settings\.json$/.test(n)); } catch { return; }
  for (const n of names) {
    const file = path.join(RUN_DIR, n);
    const cfg = await readJson<RunSettings | null>(file, null);
    if (!cfg?.env || cfg.env.AWS_BEARER_TOKEN_BEDROCK === token) continue;
    cfg.env.AWS_BEARER_TOKEN_BEDROCK = token;
    await fsp.writeFile(file, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  }
}

export const usd = (n: number) => '$' + n.toFixed(2);

export function refreshBedrockBudget() {
  budgetRun ||= budgetRefresh().finally(() => { budgetRun = null; });
  return budgetRun;
}

async function budgetRefresh() {
  budgetState ||= { files: {}, notifiedPct: 0, exhaustedAt: null, ...(await readJson<Partial<BudgetState> | null>(BUDGET_STATE_FILE, {}) || {}) };
  const cfg = await budgetConfig();
  let changed = false;
  for (const file of await bedrockTranscripts(budgetState, await snapshot())) {
    const rec = (budgetState.files[file] ||= { offset: 0, cost: 0 });
    let st; try { st = await fsp.stat(file); } catch { continue; }
    if (st.size <= rec.offset) continue;
    const { text, offset } = await readFrom(file, rec.offset);
    if (!text) continue;
    scanCost(text, rec, cfg.priceMultiplier);
    rec.offset = offset;
    changed = true;
  }
  const spent = cfg.spentOffsetUsd + Object.values(budgetState.files).reduce((t, r) => t + (r.cost || 0), 0);
  const limit = cfg.limitUsd;
  const pct = limit > 0 ? (spent / limit) * 100 : 0;
  const exhausted = limit > 0 && spent >= limit;

  if (limit > 0) {
    const crossed = stepsCrossed(budgetState.notifiedPct || 0, pct, cfg.alertStepPct);
    const top = crossed.at(-1);
    if (top && top < 100) {
      await budgetAlert(`Claude · AWS: ${top} % of budget`, `${usd(spent)} of ${usd(limit)} spent (${pct.toFixed(1)} %).`, top >= 80 ? 4 : 3);
    }
    if (top) { budgetState.notifiedPct = top; changed = true; }

    if (pct < (budgetState.notifiedPct || 0) - cfg.alertStepPct) {
      budgetState.notifiedPct = Math.floor(pct / cfg.alertStepPct) * cfg.alertStepPct; changed = true;
    }
  }

  if (exhausted) {
    if (!budgetState.exhaustedAt) {
      budgetState.exhaustedAt = Date.now(); changed = true;
      await budgetAlert('Claude · AWS: budget exhausted', `${usd(spent)} of ${usd(limit)} — Bedrock agents are being stopped, new starts are blocked.`, 5);
    }
    await setBedrockRunToken(DEAD_TOKEN);
    if (CLAUDE_BIN) {
      for (const a of await snapshot()) {
        if (a.runtime !== 'bedrock' || !a.alive || !a.id || !SHORT_ID.test(a.id)) continue;
        const r = await runClaude(['stop', a.id]);
        console.log(`  BUDGET      stop ${a.id} ${r.ok ? 'ok' : r.stderr.trim()}`);
      }
      agentsCache.at = 0;
    }
  } else if (budgetState.exhaustedAt) {
    budgetState.exhaustedAt = null; changed = true;
    const key = await runtimeKey('bedrock');
    if (key) await setBedrockRunToken(key);
    console.log(`  BUDGET      available again: ${usd(spent)} of ${usd(limit)}`);
  }

  if (changed) await writeJsonAtomic(BUDGET_STATE_FILE, budgetState);
  budgetView = { limitUsd: limit, spentUsd: spent, pct, exhausted, alertStepPct: cfg.alertStepPct, priceMultiplier: cfg.priceMultiplier, at: Date.now() };
  return budgetView;
}

export async function bedrockBlocked() {
  const b = await refreshBedrockBudget().catch(() => budgetView);
  return b?.exhausted ? `Claude · AWS: budget exhausted (${usd(b.spentUsd)} of ${usd(b.limitUsd)}). Raise the limit in ~/.flotilla/bedrock-budget.json.` : null;
}

export function startBudgetWatch() {
  setInterval(() => { refreshBedrockBudget().catch((e) => console.log(`  BUDGET      error: ${e?.message || e}`)); }, BUDGET_TICK);
}
