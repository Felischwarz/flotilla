import type { Agent, Meta, PaneState, Prefs } from './types.ts';
export let AGENTS: Agent[] = [];
export function setAgents(v: Agent[]) { AGENTS = v; return v; }
export let META: Partial<Meta> = { cwds: [], runtimes: [], defaultRuntime: 'claude' };
export function setMeta(v: Partial<Meta>) { META = v; return v; }
export const PD = new Map<string, PaneState>();            // key -> pane runtime state
export let SOUND = localStorage.getItem('fleet.sound') !== 'off';
export function setSound(v: boolean) { SOUND = v; return v; }
export let PREFS: Prefs = { sort: 'recent', group: 'none', layout: 'columns', archiveStops: true, pinsTop: true, collapsed: {} };
export function setPrefs(v: Prefs) { PREFS = v; return v; }
export let ARCHIVE_VIEW = false;
export function setArchiveView(v: boolean) { ARCHIVE_VIEW = v; return v; }
export let FOCUSED: string | null = null;          // which pane the cursor is in
export function setFocused(v: string | null) { FOCUSED = v; return v; }
