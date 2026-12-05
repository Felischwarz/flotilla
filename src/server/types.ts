import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Lane, Layout, WorkspaceInfo } from '../shared/types.ts';

export interface UiState {
  unread: Record<string, { at: number; lane: Lane | null }>;
  archived: Record<string, number>;
  pinned: Record<string, number>;
  lanes: Record<string, Lane>;
  laneAt: Record<string, number>;
  prefs: Record<string, unknown>;
  workspaces: Record<string, Layout>;
  wsInfo: Record<string, WorkspaceInfo>;
  laneRule: number;
  autoStopped: Record<string, { at: number; lane: Lane; bytes: number | null }>;
  autoStop: { min: number; waiting: boolean };
}

export interface RouteContext { req: IncomingMessage; res: ServerResponse; url: URL }

export type Routes = Record<string, (ctx: RouteContext) => unknown>;

export interface SseClient { res: ServerResponse; seq: number | null; ws: string }

export type Body = Record<string, unknown>;
