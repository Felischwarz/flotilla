import type { Agent, AgentStatus } from '../../shared/agent.ts';
import {
  formatPtyResize,
  parsePtyServerMessage,
  type AgentAction,
  type AgentsDeltaEvent,
  type AgentsResponse,
  type DispatchRequest,
  type DispatchResponse,
  type PtyServerMessage,
  type ReplyResponse,
  type TranscriptResponse,
} from '../../shared/protocol.ts';
import type { CommandResult, Meta } from '../../shared/runtime.ts';
import type { AskOption, AskQuestion, TranscriptEvent } from '../../shared/transcript.ts';

export type {
  Agent,
  AgentAction,
  AgentsDeltaEvent,
  AgentsResponse,
  AgentStatus,
  AskOption,
  AskQuestion,
  CommandResult,
  DispatchRequest,
  DispatchResponse,
  Meta,
  PtyServerMessage,
  ReplyResponse,
  TranscriptEvent,
  TranscriptResponse,
};

export { formatPtyResize, parsePtyServerMessage };

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function request<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    path,
    body === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
  );
  const data = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || data === null) throw new Error(data?.error || `${path} answered ${r.status}`);
  return data;
}

export const api = {
  agents: () => request<AgentsResponse>('/api/agents'),
  meta: () => request<Meta>('/api/meta'),
  transcript: (session: string, from?: number) =>
    request<TranscriptResponse>(
      `/api/transcript?session=${encodeURIComponent(session)}${from === undefined ? '' : `&from=${from}`}`,
    ),
  reply: (id: string, text: string) => request<ReplyResponse>('/api/reply', { id, text }),
  action: (action: AgentAction, id: string) => request<CommandResult>('/api/action', { action, id }),
  start: (payload: DispatchRequest) => request<DispatchResponse>('/api/dispatch', payload),
  read: (key: string) => request<{ ok: boolean }>('/api/read', { key, unread: false }),
  archive: (key: string) => request<{ ok: boolean }>('/api/archive', { key, archived: true }),
};

export function openAgentsFeed(handlers: {
  onOpen: () => void;
  onAgents: (agents: Agent[], seq: number | null) => void;
  onDelta: (delta: AgentsDeltaEvent, seq: number) => void;
  onError: () => void;
}): EventSource {
  const source = new EventSource('/api/events');
  source.onopen = handlers.onOpen;
  source.addEventListener('agents', (e) => {
    handlers.onAgents(JSON.parse(e.data) as Agent[], Number(e.lastEventId) || null);
  });
  source.addEventListener('agents-delta', (e) => {
    handlers.onDelta(JSON.parse(e.data) as AgentsDeltaEvent, Number(e.lastEventId));
  });
  source.onerror = handlers.onError;
  return source;
}

export function ptyWebSocketUrl(id: string, cols: number, rows: number): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}/pty?id=${encodeURIComponent(id)}&cols=${cols}&rows=${rows}`;
}
