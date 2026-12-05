export interface BudgetSummary {
  limitUsd: number;
  spentUsd: number;
  pct: number;
  exhausted: boolean;
}

export interface RuntimeEntry {
  id: string;
  label: string;
  models: string[];
  anthropicApi: boolean;
  note: string;
  budget: BudgetSummary | null;
  ready: boolean;
  reason: string;
}

export interface Meta {
  claudeBin: string | null;
  home: string;
  jobsDir: string;
  projectsDir: string;
  cwds: string[];
  runtimes: RuntimeEntry[];
  defaultRuntime: string;
  defaultEffort: string;
}

export interface CommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  cmd: string;
}
