/* The shapes that cross the wire. The server builds them, the page reads them,
   and both import them from here so the two cannot disagree about a field. */

export type Lane = 'needs' | 'failed' | 'working' | 'done' | 'stopped' | 'idle';

export interface Activity {
  kind: 'thinking' | 'tool' | 'writing';
  tool: string | null;
  at: number | null;
  said: string | null;
  model: string | null;
  effort: string | null;
}

/** One agent, as merged from state.json, `claude agents --json` and the
 *  transcript tail. The optional fields are added along the way: a record that
 *  has been through the whole snapshot carries all of them. */
export interface Agent {
  id: string | null;
  sessionId: string | null;
  state: string | null;
  /** true when `state` came from the daemon rather than a possibly stale file */
  stateLive: boolean;
  tempo: string | null;
  detail: string | null;
  intent: string | null;
  cwd: string | null;
  template: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  output: unknown;
  kind: string;
  pid: number | null;
  status: string | null;
  waitingFor: string | null;
  name: string | null;
  alive: boolean;
  startedAt?: number;

  // from state.json only
  shells?: number;
  inflight?: number;
  monitors?: number;
  wakeAt?: number | null;
  onBedrock?: boolean;

  // from the transcript
  tsize?: number;
  tmtime?: number;
  lastPromptAt?: number | null;
  model?: string | null;
  effort?: string | null;
  activity?: Activity;

  // from flotilla's own state
  lane?: Lane;
  laneAt?: number | null;
  unread?: boolean;
  archived?: boolean;
  archivedAt?: number | null;
  pinned?: boolean;
  pinnedAt?: number | null;
  autoStoppedAt?: number | null;
  runtime?: string;
}

export interface AskOption { label: string; desc: string }
export interface AskQuestion { q: string; header: string; multi: boolean; options: AskOption[] }

export type Block =
  | { t: 'text'; text: string }
  | { t: 'thinking'; text: string }
  | { t: 'tool_use'; id: string | null; name: string; input: string; ask?: AskQuestion[] | null; plan?: string | null }
  | { t: 'tool_result'; isError: boolean; forId: string | null; text: string }
  | { t: 'image' };

export interface TokenUsage { in: number; out: number; cacheRead: number; cacheWrite: number }

export interface TranscriptEvent {
  role: 'user' | 'assistant' | 'system' | 'summary';
  uuid: string | null;
  ts: string | null;
  blocks: Block[];
  sidechain?: boolean;
  /** a user line that a human actually typed */
  prompt?: boolean;
  model?: string | null;
  usage?: TokenUsage;
}

export interface ComposeConfig {
  cwd: string;
  name: string;
  model: string;
  effort: string;
  runtime: string;
  permissionMode?: string;
  agent?: string;
}

export interface LayoutPane { key: string; h?: number; compose?: ComposeConfig }
export interface LayoutColumn { w: number; panes: LayoutPane[] }
/** The desk of one window: columns of stacked panes. */
export interface Layout { cols: LayoutColumn[] }

/** The folder a workspace is about. */
export interface WorkspaceInfo {
  root: string;
  title: string;
  createdAt: number;
  usedAt: number;
  hidden?: boolean;
  allFolders?: boolean;
}

export interface BudgetSummary { limitUsd: number; spentUsd: number; pct: number; exhausted: boolean }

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

/** The result of one `claude …` command, shown to the user as the command it ran. */
export interface CommandResult { ok: boolean; stdout: string; stderr: string; cmd: string }
