import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, PROJECTS_DIR } from './config.ts';
import { readFrom } from './transcript.ts';
import { readJson, writeJsonAtomic } from './store.ts';

const USAGE_FILE = path.join(DATA_DIR, 'usage-index.json');

interface DayUsage { out: number; in: number; cacheRead: number; cacheWrite: number; msgs: number }
interface UsageIndex { files: Record<string, { offset: number }>; days: Record<string, DayUsage>; builtAt?: number }
interface UsageFields { output_tokens?: number; input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
interface TranscriptLine { timestamp?: string; message?: { usage?: UsageFields } }

let usageIdx: UsageIndex | null = null;
let usageBusy = false;

function addDay(days: Record<string, DayUsage>, d: string, u: UsageFields) {
  const t = (days[d] ||= { out: 0, in: 0, cacheRead: 0, cacheWrite: 0, msgs: 0 });
  t.out += u.output_tokens || 0;
  t.in += u.input_tokens || 0;
  t.cacheRead += u.cache_read_input_tokens || 0;
  t.cacheWrite += u.cache_creation_input_tokens || 0;
  t.msgs += 1;
}

function scanUsageText(text: string, days: Record<string, DayUsage>) {
  for (const line of text.split('\n')) {
    if (!line.includes('"output_tokens"')) continue;
    let d: TranscriptLine; try { d = JSON.parse(line); } catch { continue; }
    const u = d.message?.usage; if (!u) continue;
    const day = (d.timestamp || '').slice(0, 10);
    if (day) addDay(days, day, u);
  }
}

export async function refreshUsage(): Promise<UsageIndex | null> {
  if (usageBusy) return usageIdx;
  usageBusy = true;
  try {
    if (!usageIdx) usageIdx = await readJson<UsageIndex | null>(USAGE_FILE, null) || { files: {}, days: {} };
    let dirs = [];
    try { dirs = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true }); } catch { return usageIdx; }
    let changed = false;
    for (const dir of dirs) {
      if (!dir.isDirectory()) continue;
      let files = [];
      try { files = await fsp.readdir(path.join(PROJECTS_DIR, dir.name)); } catch { continue; }
      for (const name of files) {
        if (!name.endsWith('.jsonl')) continue;
        const p = path.join(PROJECTS_DIR, dir.name, name);
        let st; try { st = await fsp.stat(p); } catch { continue; }
        const rec = usageIdx.files[p];

        if (rec && st.size >= rec.offset) {
          if (st.size === rec.offset) continue;
          const { text, offset } = await readFrom(p, rec.offset);
          if (text) { scanUsageText(text, usageIdx.days); rec.offset = offset; changed = true; }
        } else {
          const { text, offset } = await readFrom(p, 0);
          usageIdx.files[p] = { offset };
          if (text) { scanUsageText(text, usageIdx.days); changed = true; }
        }
      }
    }
    if (changed) { usageIdx.builtAt = Date.now(); writeJsonAtomic(USAGE_FILE, usageIdx).catch(() => {}); }
    return usageIdx;
  } finally { usageBusy = false; }
}

export function usageReport(idx: UsageIndex | null) {
  const days: Record<string, DayUsage> = idx?.days || {};
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const now = new Date();
  const today = key(now);
  const out = (k: string) => days[k]?.out || 0;

  const list = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(now); d.setUTCDate(d.getUTCDate() - i);
    const k = key(d);
    list.push({ day: k, ...(days[k] || { out: 0, in: 0, cacheRead: 0, cacheWrite: 0, msgs: 0 }) });
  }

  const dow = (now.getUTCDay() + 6) % 7;
  const weekStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dow));
  let weekToDate = 0;
  for (const d = new Date(weekStart); d <= now; d.setUTCDate(d.getUTCDate() + 1)) weekToDate += out(key(d));
  const weekElapsed = Math.max(0, Math.min(1, (now.getTime() - weekStart.getTime()) / (7 * 86400000)));

  const past = list.slice(0, -1).filter((d) => d.out > 0);
  const avgDay = past.length ? Math.round(past.reduce((s, d) => s + d.out, 0) / past.length) : 0;
  const typicalWeek = avgDay * 7;

  return {
    today: out(today),
    todayVsTypical: avgDay ? out(today) / avgDay : 0,
    weekToDate,
    typicalWeek,
    weekUsedFrac: typicalWeek ? weekToDate / typicalWeek : 0,
    weekElapsedFrac: weekElapsed,
    avgDay,
    activeDays: past.length,
    weekStart: weekStart.toISOString(),
    days: list.slice(-14),
    builtAt: idx?.builtAt || null,
  };
}
