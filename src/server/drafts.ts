import path from 'node:path';
import { DATA_DIR } from './config.ts';
import { readJsonKeep, writeJsonAtomic } from './store.ts';

export const DRAFTS_FILE = path.join(DATA_DIR, 'drafts.json');

export type Drafts = Record<string, { text: string; at: number }>;
export let draftsCache: Drafts | null = null, draftsLoading: Promise<Drafts> | null = null;
export async function getDrafts() {
  if (draftsCache) return draftsCache;

  draftsLoading ||= readJsonKeep<Drafts>(DRAFTS_FILE, {}).then((d) => (draftsCache = d || {}));
  return draftsLoading;
}
export let draftFlush: NodeJS.Timeout | undefined;

const TOMBSTONE_TTL = 30 * 24 * 3600e3;
export async function setDraft(key: string, text: string) {
  const d = await getDrafts();
  const now = Date.now();
  d[key] = { text: text || '', at: now };
  for (const [k, v] of Object.entries(d)) {
    if (!v?.text && now - (v?.at || 0) > TOMBSTONE_TTL) delete d[k];
  }
  clearTimeout(draftFlush);
  draftFlush = setTimeout(() => writeJsonAtomic(DRAFTS_FILE, d).catch(() => {}), 400);
  return d;
}
