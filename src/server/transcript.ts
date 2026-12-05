import fsp from 'node:fs/promises';
import path from 'node:path';
import { PROJECTS_DIR } from './config.ts';
import type { AskQuestion, Block, TranscriptEvent } from '../shared/types.ts';

type TextBlock = Extract<Block, { t: 'text' }>;
type ToolUseBlock = Extract<Block, { t: 'tool_use' }>;

interface RawToolInput { questions?: RawQuestion[]; plan?: string }
interface RawQuestion { question?: string; header?: string; multiSelect?: boolean; options?: RawOption[] }
interface RawOption { label?: string; description?: string }
interface RawBlock { type?: string; text?: string; thinking?: string; id?: string; name?: string; input?: RawToolInput; is_error?: boolean; tool_use_id?: string; content?: unknown }
interface RawUsage { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
interface RawMessage { content?: string | RawBlock[]; model?: string; usage?: RawUsage }
interface RawLine { type?: string; isMeta?: boolean; isSidechain?: boolean; isCompactSummary?: boolean; uuid?: string; timestamp?: string; content?: string | object; message?: RawMessage }

// ---------------------------------------------------------------------------
// Transcript. Found by SEARCHING for the session file rather than computing the
// encoded project-dir name — an encoding rule is an assumption that can rot.
// ---------------------------------------------------------------------------
const transcriptPathCache = new Map<string, string>();
const transcriptMissCache = new Map<string, number>(); // sessionId -> retry-after timestamp

export async function findTranscript(sessionId: string) {
  if (!/^[0-9a-fA-F-]{8,64}$/.test(sessionId)) return null;
  const hit = transcriptPathCache.get(sessionId);
  if (hit) { try { await fsp.access(hit); return hit; } catch { transcriptPathCache.delete(sessionId); } }
  // Without this, an agent that has no transcript yet would rescan every
  // project directory on every 1.5s snapshot.
  const miss = transcriptMissCache.get(sessionId);
  if (miss && Date.now() < miss) return null;
  let dirs = [];
  try { dirs = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true }); } catch { return null; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const p = path.join(PROJECTS_DIR, d.name, `${sessionId}.jsonl`);
    try { await fsp.access(p); transcriptPathCache.set(sessionId, p); return p; } catch {}
  }
  transcriptMissCache.set(sessionId, Date.now() + 20000);
  return null;
}

/** Read a byte range [from, EOF) and stop at the last complete line. */
export async function readFrom(file: string, from: number) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    if (from >= size) return { text: '', offset: size, size };
    const len = size - from;
    const buf = Buffer.allocUnsafe(len);
    await fh.read(buf, 0, len, from);
    const text = buf.toString('utf8');
    const cut = text.lastIndexOf('\n');
    if (cut < 0) return { text: '', offset: from, size };
    return { text: text.slice(0, cut + 1), offset: from + Buffer.byteLength(text.slice(0, cut + 1)), size };
  } finally {
    await fh.close();
  }
}

/** Read at most `maxBytes` from the END of a file, dropping a partial first line. */
export async function readTail(file: string, maxBytes: number) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - maxBytes);
    const len = size - start;
    const buf = Buffer.allocUnsafe(len);
    await fh.read(buf, 0, len, start);
    let text = buf.toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      text = nl >= 0 ? text.slice(nl + 1) : '';
    }
    return { text, truncated: start > 0, size };
  } finally {
    await fh.close();
  }
}

/* Claude Code's own bookkeeping. `attachment` records are its internal context
   notes (which skills loaded, which MCP servers, a file-change summary) — they
   were rendering as a bare "[attachment]" line that said nothing, and Claude's
   own view does not show them either. */
const SKIP_TYPES = new Set<string | undefined>([
  'agent-setting', 'mode', 'permission-mode', 'queue-operation',
  'file-history-snapshot', 'file-history-delta', 'last-prompt',
  'ai-title', 'agent-name', 'attachment',
]);

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((b: string | { text?: string }) => (typeof b === 'string' ? b : b?.text || '')).join('');
  }
  return '';
}

function clip(s: string | object | null | undefined, n: number): string {
  s = typeof s === 'string' ? s : JSON.stringify(s ?? null);
  if (s == null) return '';
  return s.length > n ? s.slice(0, n) + `\n… [${s.length - n} more characters]` : s;
}

/* Which user lines are YOURS.
   A `user` line in the transcript is not the same thing as "something you
   typed": tool results, injected reminders and the stdout of a local command
   all ride on the user role. The prompt jumper and the "you" styling must land
   only on real turns, so the decision is made ONCE, here, and shipped as a
   flag — two consumers guessing separately is how they drift apart. */
const INJECTED_ONLY = /^\s*<(local-command-stdout|command-name|command-message|command-args|user-memory-input)\b/;
function looksTyped(said: string): boolean {
  const bare = said.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (!bare) return false;                    // nothing but an injected reminder
  return !INJECTED_ONLY.test(bare);
}

/* Two tool calls are not plumbing — they are the agent handing the turn back.
   A question and a plan-for-approval are the only things in a transcript that
   BLOCK, and rendering them as the 385th grey "tool call" row is how they get
   missed. The shape is pulled apart here rather than in the browser for the
   same reason `prompt` is: one decision, shipped as data, so the renderer and
   the filter cannot disagree about what counts as important. */
function parseAsk(input: RawToolInput | undefined): AskQuestion[] | null {
  const qs = Array.isArray(input?.questions) ? input.questions : [];
  const out = qs.slice(0, 4).map((q) => ({
    q: String(q?.question || '').slice(0, 800),
    header: String(q?.header || '').slice(0, 40),
    multi: Boolean(q?.multiSelect),
    options: (Array.isArray(q?.options) ? q.options : []).slice(0, 8).map((o) => ({
      label: String(o?.label || '').slice(0, 240),
      desc: String(o?.description || '').slice(0, 900),
    })),
  }));
  return out.length ? out : null;
}

export function parseTranscript(text: string): TranscriptEvent[] {
  const events: TranscriptEvent[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d: RawLine;
    try { d = JSON.parse(line); } catch { continue; }
    const t = d.type;
    if (SKIP_TYPES.has(t)) continue;

    if (t === 'user') {
      if (d.isMeta) continue;
      const c = d.message?.content;
      const blocks: Block[] = [];
      if (typeof c === 'string') {
        if (c.trim()) blocks.push({ t: 'text', text: c });
      } else if (Array.isArray(c)) {
        for (const b of c) {
          if (b?.type === 'text' && b.text?.trim()) blocks.push({ t: 'text', text: b.text });
          else if (b?.type === 'tool_result') {
            blocks.push({
              t: 'tool_result',
              isError: Boolean(b.is_error),
              // The id travels so the browser can pair a result with its call
              // even when a delta read splits the two across two responses.
              forId: b.tool_use_id || null,
              text: clip(textOf(b.content) || JSON.stringify(b.content ?? ''), 4000),
            });
          } else if (b?.type === 'image') blocks.push({ t: 'image' });
        }
      }
      if (!blocks.length) continue;
      const said = blocks.filter((b): b is TextBlock => b.t === 'text').map((b) => b.text).join('\n');
      // A compaction carry-over rides on the user role and is the longest
      // "user message" in any transcript — thousands of words that you never
      // wrote. Claude Code flags it itself (`isCompactSummary`), so this is a
      // structural fact, not a string match on a sentence that may change.
      if (d.isCompactSummary) {
        events.push({ role: 'summary', uuid: d.uuid || null, ts: d.timestamp || null, blocks: [{ t: 'text', text: said }] });
        continue;
      }
      const prompt = !d.isSidechain && !!said && looksTyped(said);
      events.push({ role: 'user', uuid: d.uuid || null, ts: d.timestamp || null, sidechain: !!d.isSidechain, prompt, blocks });
    } else if (t === 'assistant') {
      const m: RawMessage = d.message || {};
      const blocks: Block[] = [];
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type === 'text' && b.text?.trim()) blocks.push({ t: 'text', text: b.text });
        else if (b?.type === 'thinking' && b.thinking?.trim()) blocks.push({ t: 'thinking', text: b.thinking });
        else if (b?.type === 'tool_use') {
          const name = b.name || 'tool';
          const blk: ToolUseBlock = { t: 'tool_use', id: b.id || null, name, input: clip(JSON.stringify(b.input ?? {}, null, 1), 2500) };
          if (name === 'AskUserQuestion') blk.ask = parseAsk(b.input);
          else if (name === 'ExitPlanMode') blk.plan = String(b.input?.plan || '').slice(0, 20000) || null;
          blocks.push(blk);
        }
      }
      if (!blocks.length) continue;
      const u = m.usage || {};
      events.push({
        role: 'assistant',
        // The transcript line's own id. The browser dedupes on it: two reads
        // that overlap (a tail racing a tail) must not draw the line twice.
        uuid: d.uuid || null,
        ts: d.timestamp || null,
        sidechain: !!d.isSidechain,
        model: m.model || null,
        usage: { in: u.input_tokens ?? 0, out: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
        blocks,
      });
    } else if (t === 'system') {
      // Only if it actually says something. Falling back to `subtype` printed
      // bare labels like "stop_hook_summary" and "turn_duration" as if they
      // were messages.
      const s = clip(d.content || '', 1200).trim();
      if (s) events.push({ role: 'system', uuid: d.uuid || null, ts: d.timestamp || null, blocks: [{ t: 'text', text: s }] });
    }
  }
  return events;
}
