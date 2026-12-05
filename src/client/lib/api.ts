import type { Agent, CommandResult, Lane, Meta, TranscriptEvent } from '../../shared/types.ts';

export type AgentStatus = Lane;
export type { Agent, Meta, TranscriptEvent };

async function request<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

  const data = await r.json().catch(() => null) as (T & { error?: string }) | null;
  if (!r.ok || data === null) throw new Error(data?.error || `${path} answered ${r.status}`);
  return data;
}

export interface TranscriptPage { events: TranscriptEvent[]; offset: number }
export interface NewAgent { prompt: string; cwd: string; effort: string }

export const api = {
  agents: () => request<{ seq: number; agents: Agent[] }>('/api/agents'),
  meta: () => request<Meta>('/api/meta'),
  transcript: (session: string, from?: number) =>
    request<TranscriptPage>(`/api/transcript?session=${encodeURIComponent(session)}${from === undefined ? '' : `&from=${from}`}`),
  reply: (id: string, text: string) => request<{ ok: boolean; error?: string }>('/api/reply', { id, text }),
  action: (action: 'stop' | 'respawn' | 'rm', id: string) => request<CommandResult>('/api/action', { action, id }),
  start: (a: NewAgent) => request<CommandResult>('/api/dispatch', a),
  read: (key: string) => request('/api/read', { key, unread: false }),
  archive: (key: string) => request('/api/archive', { key, archived: true }),
};
