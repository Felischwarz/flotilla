import path from 'node:path';
import { DATA_DIR } from './config.js';
import { readJsonKeep, writeJsonAtomic } from './store.js';

export const DRAFTS_FILE = path.join(DATA_DIR, 'drafts.json');

export let draftsCache = null, draftsLoading = null;
export async function getDrafts() {
  if (draftsCache) return draftsCache;
  // the promise is cached for the same reason as getUi's: two early requests
  // must not each install their own object
  draftsLoading ||= readJsonKeep(DRAFTS_FILE, {}).then((d) => (draftsCache = d || {}));
  return draftsLoading;
}
export let draftFlush = null;
/* Deleting a draft leaves a TOMBSTONE, it does not remove the key.
   The client keeps a localStorage mirror and merges "newer wins" on load — and
   a deleted key is simply absent from the server file, so it can never be
   newer than anything. A stale local copy therefore resurrected itself on
   every reload, forever, and clearing a draft in one browser never reached
   another. An empty entry with a timestamp is a fact that can win.
   Tombstones older than TOMBSTONE_TTL are dropped; by then nothing is left to
   out-vote. */
const TOMBSTONE_TTL = 30 * 24 * 3600e3;
export async function setDraft(key, text) {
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
