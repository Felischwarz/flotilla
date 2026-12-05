import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Agent } from '../../shared/agent.ts';
import type { BudgetSummary } from '../../shared/runtime.ts';
import type { AgentService } from '../agents/service.ts';
import { SHORT_ID, type ClaudeCli } from '../infra/claude.ts';
import { readJson, writeJsonAtomic } from '../infra/store.ts';
import { readFrom, type TranscriptFiles } from '../transcript/files.ts';
import { BUDGET_DEFAULTS, scanCost, stepsCrossed } from './budget.ts';
import type { RuntimeStore } from './keys.ts';

export type BudgetView = BudgetSummary & { alertStepPct: number; priceMultiplier: number; at: number };

interface FileRecord {
  offset: number;
  cost: number;
}

interface BudgetState {
  files: Record<string, FileRecord>;
  notifiedPct: number;
  exhaustedAt: number | null;
}

interface RunSettings {
  env?: Record<string, string>;
}

const BUDGET_TICK = 30000;
const DEAD_TOKEN = 'BUDGET-EXHAUSTED-flotilla';

export const usd = (n: number): string => `$${n.toFixed(2)}`;

export class BedrockBudgetTracker {
  private readonly budgetFile: string;
  private readonly stateFile: string;
  private readonly runtimes: RuntimeStore;
  private readonly agents: AgentService;
  private readonly transcripts: TranscriptFiles;
  private readonly claude: ClaudeCli;
  private state: BudgetState | null = null;
  private view: BudgetView | null = null;
  private inFlight: Promise<BudgetView> | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(deps: {
    dataDir: string;
    runtimes: RuntimeStore;
    agents: AgentService;
    transcripts: TranscriptFiles;
    claude: ClaudeCli;
  }) {
    this.budgetFile = path.join(deps.dataDir, 'bedrock-budget.json');
    this.stateFile = path.join(deps.dataDir, 'bedrock-budget-state.json');
    this.runtimes = deps.runtimes;
    this.agents = deps.agents;
    this.transcripts = deps.transcripts;
    this.claude = deps.claude;
  }

  get currentView(): BudgetView | null {
    return this.view;
  }

  refresh(): Promise<BudgetView> {
    this.inFlight ||= this.runRefresh().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  async blockedReason(): Promise<string | null> {
    const b = await this.refresh().catch(() => this.view);
    return b?.exhausted
      ? `Claude · AWS: budget exhausted (${usd(b.spentUsd)} of ${usd(b.limitUsd)}). Raise the limit in ~/.flotilla/bedrock-budget.json.`
      : null;
  }

  start(): void {
    this.timer = setInterval(() => {
      this.refresh().catch((e) => console.log(`  BUDGET      error: ${(e as Error)?.message || e}`));
    }, BUDGET_TICK);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async budgetConfig(): Promise<Record<string, number>> {
    const saved = await readJson<Record<string, number> | null>(this.budgetFile, {});
    const cfg: Record<string, number> = { ...BUDGET_DEFAULTS, ...(saved || {}) };
    for (const k of Object.keys(BUDGET_DEFAULTS)) cfg[k] = Math.max(0, Number(cfg[k]) || 0);
    if (!cfg.priceMultiplier) cfg.priceMultiplier = 1;
    return cfg;
  }

  private async bedrockTranscripts(state: BudgetState, list: Agent[]): Promise<string[]> {
    const out = new Set(Object.keys(state.files));
    for (const a of list) {
      if (a.runtime !== 'bedrock' || !a.sessionId) continue;
      const main = await this.transcripts.find(a.sessionId);
      if (!main) continue;
      out.add(main);
      const subDir = path.join(main.slice(0, -'.jsonl'.length), 'subagents');
      try {
        for (const f of await fsp.readdir(subDir)) {
          if (f.endsWith('.jsonl')) out.add(path.join(subDir, f));
        }
      } catch {}
    }
    return [...out];
  }

  private alert(title: string, message: string): void {
    console.log(`  BUDGET      ${title} — ${message}`);
    execFile(
      'osascript',
      ['-e', `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)} sound name "Glass"`],
      () => {},
    );
  }

  private async setRunToken(token: string): Promise<void> {
    let names: string[];
    try {
      names = (await fsp.readdir(this.runtimes.runDir)).filter((n) => /^bedrock-.*\.settings\.json$/.test(n));
    } catch {
      return;
    }
    for (const n of names) {
      const file = path.join(this.runtimes.runDir, n);
      const cfg = await readJson<RunSettings | null>(file, null);
      if (!cfg?.env || cfg.env.AWS_BEARER_TOKEN_BEDROCK === token) continue;
      cfg.env.AWS_BEARER_TOKEN_BEDROCK = token;
      await fsp.writeFile(file, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
    }
  }

  private async runRefresh(): Promise<BudgetView> {
    this.state ||= {
      files: {},
      notifiedPct: 0,
      exhaustedAt: null,
      ...((await readJson<Partial<BudgetState> | null>(this.stateFile, {})) || {}),
    };
    const cfg = await this.budgetConfig();
    let changed = false;

    const currentAgents = await this.agents.snapshot();
    for (const file of await this.bedrockTranscripts(this.state, currentAgents)) {
      const rec = (this.state.files[file] ||= { offset: 0, cost: 0 });
      let st;
      try {
        st = await fsp.stat(file);
      } catch {
        continue;
      }
      if (st.size <= rec.offset) continue;
      const { text, offset } = await readFrom(file, rec.offset);
      if (!text) continue;
      scanCost(text, rec, cfg.priceMultiplier);
      rec.offset = offset;
      changed = true;
    }

    const spent = cfg.spentOffsetUsd + Object.values(this.state.files).reduce((t, r) => t + (r.cost || 0), 0);
    const limit = cfg.limitUsd;
    const pct = limit > 0 ? (spent / limit) * 100 : 0;
    const exhausted = limit > 0 && spent >= limit;

    if (limit > 0) {
      const crossed = stepsCrossed(this.state.notifiedPct || 0, pct, cfg.alertStepPct);
      const top = crossed.at(-1);
      if (top && top < 100) {
        this.alert(`Claude · AWS: ${top} % of budget`, `${usd(spent)} of ${usd(limit)} spent (${pct.toFixed(1)} %).`);
      }
      if (top) {
        this.state.notifiedPct = top;
        changed = true;
      }
      if (pct < (this.state.notifiedPct || 0) - cfg.alertStepPct) {
        this.state.notifiedPct = Math.floor(pct / cfg.alertStepPct) * cfg.alertStepPct;
        changed = true;
      }
    }

    if (exhausted) {
      if (!this.state.exhaustedAt) {
        this.state.exhaustedAt = Date.now();
        changed = true;
        this.alert(
          'Claude · AWS: budget exhausted',
          `${usd(spent)} of ${usd(limit)} — Bedrock agents are being stopped, new starts are blocked.`,
        );
      }
      await this.setRunToken(DEAD_TOKEN);
      if (this.claude.bin) {
        for (const a of currentAgents) {
          if (a.runtime !== 'bedrock' || !a.alive || !a.id || !SHORT_ID.test(a.id)) continue;
          const r = await this.claude.run(['stop', a.id]);
          console.log(`  BUDGET      stop ${a.id} ${r.ok ? 'ok' : r.stderr.trim()}`);
        }
        this.agents.invalidate();
      }
    } else if (this.state.exhaustedAt) {
      this.state.exhaustedAt = null;
      changed = true;
      const key = await this.runtimes.runtimeKey('bedrock');
      if (key) await this.setRunToken(key);
      console.log(`  BUDGET      available again: ${usd(spent)} of ${usd(limit)}`);
    }

    if (changed) await writeJsonAtomic(this.stateFile, this.state);
    this.view = {
      limitUsd: limit,
      spentUsd: spent,
      pct,
      exhausted,
      alertStepPct: cfg.alertStepPct,
      priceMultiplier: cfg.priceMultiplier,
      at: Date.now(),
    };
    return this.view;
  }
}
