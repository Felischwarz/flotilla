import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentStatus, Layout, WorkspaceInfo } from '../shared/types.ts';

export interface UiState {
  unread: Record<string, { at: number; status: AgentStatus | null }>;
  archived: Record<string, number>;
  pinned: Record<string, number>;
  statuses: Record<string, AgentStatus>;
  statusAt: Record<string, number>;
  prefs: Record<string, unknown>;
  workspaces: Record<string, Layout>;
  wsInfo: Record<string, WorkspaceInfo>;
  statusRule: number;
  autoStopped: Record<string, { at: number; status: AgentStatus; bytes: number | null }>;
  autoStop: { min: number; waiting: boolean };
}

export interface RouteContext { req: IncomingMessage; res: ServerResponse; url: URL }

export type Routes = Record<string, (ctx: RouteContext) => unknown>;

export interface SseClient { res: ServerResponse; seq: number | null; ws: string }

export type Body = Record<string, unknown>;
