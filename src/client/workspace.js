import { paintWsChip } from './workspace-dialog.js';
import { META } from './state.js';

/* ------------------------------------------------------------ workspaces */
/* ONE WINDOW, ONE FOLDER. `?ws=` names the workspace (none = "main"); the
   server says which folder it is about. That folder decides what the list
   shows, where a new agent starts and what "mark all read" touches. Drafts,
   unread marks, pins and the archive belong to the AGENT — and an agent lives
   in exactly one folder — so none of them needs a per-workspace copy.
   `ALL_FOLDERS` is the way out when you want to see everything anyway. */
export const WS = new URLSearchParams(location.search).get('ws') || 'main';
export const TAB_ID = Math.random().toString(36).slice(2, 10);
export let WSINFO = null;          // { root, title, … } of THIS window, from the server
export let ROOT = '';              // '' until loaded = no filter, never "nothing"
export let ALL_FOLDERS = false;
export function storeAllFolders(v) { ALL_FOLDERS = v; return v; }
export let WS_LIST = null;         // GET /api/workspaces: every workspace + the folders agents work in
export function setWsList(v) { WS_LIST = v; return v; }
export let WS_ERR = '';            // set when this window could not load its desk
export function setWsErr(v) { WS_ERR = v; return v; }
export const underRoot = (cwd, root) => !root || !cwd || cwd === root || String(cwd).startsWith(root.endsWith('/') ? root : root + '/');
export const inWorkspace = (a) => ALL_FOLDERS || underRoot(a.cwd, ROOT);
/** Where a new agent starts: this workspace's folder. */
export const defaultCwd = () => ROOT || META.cwds?.[0] || '';
export const baseName = (p) => String(p || '').replace(/\/+$/, '').split('/').pop() || p || '';
const slugOf = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
/** The folder's name — plus the workspace's own name when two could share it
 *  ("my-app (w2)"), so the tab strip and the list can tell them apart. */
export const wsLabel = (info = WSINFO, name = WS) => {
  if (info?.title) return info.title;
  const b = baseName(info?.root) || name;
  return name === 'main' || name === slugOf(b) ? b : `${b} (${name})`;
};
export function setWsInfo(info) {
  WSINFO = info || null;
  ROOT = WSINFO?.root || '';
  ALL_FOLDERS = Boolean(WSINFO?.allFolders);
  paintWsChip();
}
