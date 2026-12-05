import type { Agent, CommandResult, Lane, Meta, TranscriptEvent } from '../../shared/types.ts';

export type { Agent, Lane, Meta, TranscriptEvent };

async function send<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  // A proxy or a dying server answers in something other than JSON; that is still just a failed call.
  const data = await r.json().catch(() => null) as (T & { error?: string }) | null;
  if (!r.ok || data === null) throw new Error(data?.error || `${path} answered ${r.status}`);
  return data;
}

export interface TranscriptPage { events: TranscriptEvent[]; offset: number }
export interface NewAgent { prompt: string; cwd: string; name: string; model: string; effort: string }
export interface Usage { weekUsedFrac?: number; weekElapsedFrac?: number }
export interface Memory { sys: { used: number; total: number; swapUsed: number } | null }

export const api = {
  agents: () => send<{ seq: number; agents: Agent[] }>('/api/agents'),
  meta: () => send<Meta>('/api/meta'),
  transcript: (session: string, from?: number) =>
    send<TranscriptPage>(`/api/transcript?session=${encodeURIComponent(session)}${from === undefined ? '' : `&from=${from}`}`),
  reply: (id: string, text: string) => send<{ ok: boolean; error?: string }>('/api/reply', { id, text }),
  action: (action: 'stop' | 'respawn' | 'rm', id: string) => send<CommandResult>('/api/action', { action, id }),
  start: (a: NewAgent) => send<CommandResult>('/api/dispatch', a),
  read: (key: string) => send('/api/read', { key, unread: false }),
  archive: (key: string) => send('/api/archive', { key, archived: true }),
  usage: () => send<Usage>('/api/usage'),
  memory: () => send<Memory>('/api/memory'),
  restart: () => send('/api/restart', {}),
};
