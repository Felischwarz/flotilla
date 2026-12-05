import type { Agent } from './agent.ts';
import type { CommandResult } from './runtime.ts';
import type { TranscriptEvent } from './transcript.ts';

export type AgentAction = 'stop' | 'respawn' | 'rm';

export interface AgentsResponse {
  seq: number;
  agents: Agent[];
}

export interface AgentsDeltaEvent {
  changed: Agent[];
  gone: string[];
}

export interface TranscriptResponse {
  sessionId: string;
  events: TranscriptEvent[];
  offset: number;
  size?: number;
  delta?: boolean;
  truncated?: boolean;
  shown?: number;
  file?: string;
  error?: string;
}

export interface DispatchRequest {
  prompt: string;
  cwd: string;
  effort?: string;
  runtime?: string;
  model?: string;
  name?: string;
  agent?: string;
  permissionMode?: string;
}

export interface DispatchResponse extends CommandResult {
  runtime: string;
}

export interface ReplyResponse {
  ok: boolean;
  name?: string;
  error?: string;
}

export type PtyServerMessage =
  | { t: 'started'; cmd: string; pid: number }
  | { t: 'exit'; code: number }
  | { t: 'fatal'; msg: string };

export const PTY_RESIZE_PREFIX = '\x00resize:';

export const formatPtyResize = (cols: number, rows: number): string =>
  `${PTY_RESIZE_PREFIX}${cols},${rows}`;

export function parsePtyResize(data: string): { cols: number; rows: number } | null {
  if (!data.startsWith(PTY_RESIZE_PREFIX)) return null;
  const [cols, rows] = data.slice(PTY_RESIZE_PREFIX.length).split(',').map(Number);
  if (!(cols > 0) || !(rows > 0)) return null;
  return { cols, rows };
}

export function parsePtyServerMessage(data: string): PtyServerMessage | null {
  if (!data.startsWith('{"t":')) return null;
  try {
    const parsed = JSON.parse(data) as Partial<PtyServerMessage>;
    if (parsed.t === 'started' && typeof parsed.cmd === 'string' && typeof parsed.pid === 'number') {
      return { t: 'started', cmd: parsed.cmd, pid: parsed.pid };
    }
    if (parsed.t === 'exit' && typeof parsed.code === 'number') {
      return { t: 'exit', code: parsed.code };
    }
    if (parsed.t === 'fatal' && typeof parsed.msg === 'string') {
      return { t: 'fatal', msg: parsed.msg };
    }
    return null;
  } catch {
    return null;
  }
}
