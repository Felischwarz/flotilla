import fsp from 'node:fs/promises';
import type { Activity, Agent } from '../../shared/agent.ts';
import { readTail, type TranscriptFiles } from '../transcript/files.ts';

interface TailBlock {
  type?: string;
  name?: string;
  text?: string;
}

interface TailLine {
  type?: string;
  operation?: string;
  isMeta?: boolean;
  timestamp?: string;
  effort?: string;
  message?: { model?: string; content?: TailBlock[] };
}

interface PromptLine {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  timestamp?: string;
  message?: { content?: string | TailBlock[] };
}

type CachedTail = Pick<Agent, 'lastPromptAt' | 'model' | 'effort' | 'activity' | 'waitingFor'>;

const PROMPT_WINDOW = 6 * 1024 * 1024;
const TAIL_POOL = 8;
const STALL_MS = 3 * 60 * 1000;

export function activityFromTail(text: string): Activity | null {
  let last: TailLine | null = null;
  let lastAssistantTool: string | null = null;
  let lastSaid: string | null = null;
  let model: string | null = null;
  let effort: string | null = null;

  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d: TailLine;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (d.type !== 'assistant' && d.type !== 'user') continue;
    if (d.isMeta) continue;
    last = d;
    if (d.type === 'assistant') {
      if (d.message?.model) model = d.message.model;
      if (d.effort) effort = d.effort;
      const blocks = d.message?.content || [];
      const tools = blocks.filter((b) => b?.type === 'tool_use').map((b) => b.name ?? null);
      lastAssistantTool = tools.length ? tools[tools.length - 1] : null;
      const said = blocks.filter((b) => b?.type === 'text' && b.text?.trim()).map((b) => b.text).pop();
      if (said) lastSaid = said.replace(/\s+/g, ' ').trim().slice(0, 240);
    }
  }
  if (!last) return null;

  const at = last.timestamp ? Date.parse(last.timestamp) : null;
  let kind: Activity['kind'] = 'thinking';
  let tool: string | null = null;
  if (last.type === 'assistant') {
    const blocks = last.message?.content || [];
    if (blocks.some((b) => b?.type === 'tool_use')) {
      kind = 'tool';
      tool = lastAssistantTool;
    } else if (blocks.some((b) => b?.type === 'thinking')) {
      kind = 'thinking';
    } else {
      kind = 'writing';
    }
  } else {
    kind = 'thinking';
    tool = lastAssistantTool;
  }
  return { kind, tool, at, said: lastSaid, model, effort };
}

function lastPromptIn(text: string): number | null {
  let at: number | null = null;
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"user"')) continue;
    let d: PromptLine;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (d.type !== 'user' || d.isMeta || d.isSidechain) continue;
    const c = d.message?.content;
    let real = false;
    if (typeof c === 'string') real = c.trim().length > 0;
    else if (Array.isArray(c)) {
      real = c.some((b) => b?.type === 'text' && b.text?.trim()) && !c.some((b) => b?.type === 'tool_result');
    }
    if (real && d.timestamp) at = Date.parse(d.timestamp) || at;
  }
  return at;
}

function stalledSince(text: string): number | null {
  let pending: number | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d: TailLine;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (d.type === 'queue-operation') {
      pending = d.operation === 'enqueue' ? Date.parse(d.timestamp ?? '') || null : null;
    } else if (d.type === 'assistant' || d.type === 'user') {
      pending = null;
    }
  }
  return pending;
}

async function forEachPooled<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const item = items[i++];
      try {
        await fn(item);
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export class ActivityEnricher {
  private readonly transcripts: TranscriptFiles;
  private readonly cfgSeen = new Map<string, { model?: string | null; effort?: string | null }>();
  private readonly promptCache = new Map<string, { at: number | null; retryAt?: number; scanned?: number }>();
  private readonly tailCache = new Map<string, { key: string; data: CachedTail }>();

  constructor(transcripts: TranscriptFiles) {
    this.transcripts = transcripts;
  }

  async enrich(list: Agent[]): Promise<Agent[]> {
    await forEachPooled(list, TAIL_POOL, (agent) => this.enrichOne(agent));
    return list;
  }

  private async enrichOne(a: Agent): Promise<void> {
    if (!a.sessionId) return;
    const file = await this.transcripts.find(a.sessionId);
    if (!file) return;

    let st;
    try {
      st = await fsp.stat(file);
      a.tsize = st.size;
      a.tmtime = st.mtimeMs;
    } catch {
      return;
    }

    const busy = a.alive && (a.state === 'working' || a.processStatus === 'busy');
    const key = `${st.mtimeMs}:${st.size}:${busy ? 1 : 0}`;
    const hit = this.tailCache.get(a.sessionId);
    if (hit && hit.key === key) {
      Object.assign(a, Object.fromEntries(Object.entries(hit.data).filter(([, v]) => v !== undefined)));
      return;
    }

    try {
      a.lastPromptAt = await this.findLastPrompt(file, a.sessionId, a.tsize);
    } catch {}

    const sid = a.sessionId;
    const keep = () =>
      this.tailCache.set(sid, {
        key,
        data: {
          lastPromptAt: a.lastPromptAt,
          model: a.model,
          effort: a.effort,
          activity: a.activity,
          waitingFor: a.waitingFor,
        },
      });

    try {
      const { text } = await readTail(file, busy ? 64 * 1024 : 24 * 1024);
      const act = activityFromTail(text);
      const seen = this.cfgSeen.get(sid) || {};
      if (act?.model) seen.model = act.model;
      if (act?.effort) seen.effort = act.effort;
      if (seen.model || seen.effort) this.cfgSeen.set(sid, seen);
      a.model = seen.model || null;
      a.effort = seen.effort || null;

      if (!a.waitingFor && a.alive && a.processStatus === 'idle' && a.state === 'working') {
        const since = stalledSince(text);
        if (since && Date.now() - since > STALL_MS) {
          a.waitingFor = 'stalled: a background result arrived but never woke it. Reply to nudge it.';
        }
      }

      if (!busy) {
        keep();
        return;
      }

      if (act) a.activity = act;
      const fresh = lastPromptIn(text);
      if (fresh && (!a.lastPromptAt || fresh > a.lastPromptAt)) {
        a.lastPromptAt = fresh;
        this.promptCache.set(sid, { at: fresh, scanned: a.tsize });
      }
      keep();
    } catch {}
  }

  private async findLastPrompt(file: string, sessionId: string, size: number): Promise<number | null> {
    const hit = this.promptCache.get(sessionId);
    if (hit && (hit.at !== null || Date.now() < (hit.retryAt ?? 0))) return hit.at;

    const { text } = await readTail(file, PROMPT_WINDOW);
    const at = lastPromptIn(text);
    this.promptCache.set(sessionId, {
      at,
      retryAt: Date.now() + (at === null && size > PROMPT_WINDOW ? 60000 : 3600000),
    });
    return at;
  }
}
