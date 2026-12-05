export type AgentStatus = 'needs' | 'failed' | 'working' | 'done' | 'stopped' | 'idle';

export interface Activity {
  kind: 'thinking' | 'tool' | 'writing';
  tool: string | null;
  at: number | null;
  said: string | null;
  model: string | null;
  effort: string | null;
}

export interface Agent {
  id: string | null;
  sessionId: string | null;
  state: string | null;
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
  processStatus: string | null;
  waitingFor: string | null;
  name: string | null;
  alive: boolean;
  startedAt?: number;
  shells?: number;
  inflight?: number;
  monitors?: number;
  wakeAt?: number | null;
  onBedrock?: boolean;
  tsize?: number;
  tmtime?: number;
  lastPromptAt?: number | null;
  model?: string | null;
  effort?: string | null;
  activity?: Activity;
  status?: AgentStatus;
  statusAt?: number | null;
  unread?: boolean;
  archived?: boolean;
  archivedAt?: number | null;
  runtime?: string;
}

export const ATTENTION_STATUSES: readonly AgentStatus[] = ['needs', 'failed'];

export const STATUS_LABELS: Record<AgentStatus, string> = {
  needs: 'Needs you',
  failed: 'Failed',
  working: 'Working',
  done: 'Done',
  idle: 'Idle',
  stopped: 'Stopped',
};

export const agentKey = (agent: Pick<Agent, 'id' | 'sessionId'>): string =>
  agent.id || `sess:${agent.sessionId}`;

export const statusLabel = (status: AgentStatus): string => STATUS_LABELS[status];
