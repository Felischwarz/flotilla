import type { Agent, WorkspaceInfo } from './types.ts';
import { paintWsChip } from './workspace-dialog.ts';
import { META } from './state.ts';

export interface WsEntry {
  name: string; title: string; root: string; hidden: boolean; createdAt: number; usedAt: number;
  panes: number; agents: number; unread: number; live: number;
}
export interface WsFolder { root: string; agents: number; covered: boolean }
export interface WsList { workspaces: WsEntry[]; folders: WsFolder[]; home: string }

/* ------------------------------------------------------------ workspaces */
/* ONE WINDOW, ONE FOLDER. `?ws=` names the workspace (none = "main"); the
   server says which folder it is about. That folder decides what the list
   shows, where a new agent starts and what "mark all read" touches. Drafts,
   unread marks, pins and the archive belong to the AGENT — and an agent lives
   in exactly one folder — so none of them needs a per-workspace copy.
   `ALL_FOLDERS` is the way out when you want to see everything anyway. */
export const WS = new URLSearchParams(location.search).get('ws') || 'main';
export const TAB_ID = Math.random().toString(36).slice(2, 10);
export let WSINFO: WorkspaceInfo | null = null;          // { root, title, … } of THIS window, from the server
export let ROOT = '';              // '' until loaded = no filter, never "nothing"
export let ALL_FOLDERS = false;
export function storeAllFolders(v: boolean) { ALL_FOLDERS = v; return v; }
export let WS_LIST: WsList | null = null;         // GET /api/workspaces: every workspace + the folders agents work in
export function setWsList(v: WsList) { WS_LIST = v; return v; }
export let WS_ERR = '';            // set when this window could not load its desk
export function setWsErr(v: string) { WS_ERR = v; return v; }
export const underRoot = (cwd: string | null | undefined, root: string | null | undefined) => !root || !cwd || cwd === root || String(cwd).startsWith(root.endsWith('/') ? root : root + '/');
export const inWorkspace = (a: Agent) => ALL_FOLDERS || underRoot(a.cwd, ROOT);
/** Where a new agent starts: this workspace's folder. */
export const defaultCwd = () => ROOT || META.cwds?.[0] || '';
export const baseName = (p: string | null | undefined) => String(p || '').replace(/\/+$/, '').split('/').pop() || p || '';
const slugOf = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
/** The folder's name — plus the workspace's own name when two could share it
 *  ("my-app (w2)"), so the tab strip and the list can tell them apart. */
export const wsLabel = (info: WorkspaceInfo | null = WSINFO, name = WS) => {
  if (info?.title) return info.title;
  const b = baseName(info?.root) || name;
  return name === 'main' || name === slugOf(b) ? b : `${b} (${name})`;
};
export function setWsInfo(info: WorkspaceInfo | null) {
  WSINFO = info || null;
  ROOT = WSINFO?.root || '';
  ALL_FOLDERS = Boolean(WSINFO?.allFolders);
  paintWsChip();
}
