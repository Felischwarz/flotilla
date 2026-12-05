
export let AGENTS = [];
export function setAgents(v) { AGENTS = v; return v; }
export let META = { cwds: [], runtimes: [], defaultRuntime: 'claude' };
export function setMeta(v) { META = v; return v; }
export const PD = new Map();            // key -> pane runtime state
export let SOUND = localStorage.getItem('fleet.sound') !== 'off';
export function setSound(v) { SOUND = v; return v; }
/* NOT a limit any more, and nothing enforces it. Panes used to be evicted from
   the left once you passed it, which is how open views "closed by themselves" —
   with a compose pane that was the only reference to a half-written idea, so
   the text became unreachable. The strip is a workspace: it only ever loses a
   pane because you closed that pane. Kept as the number where a strip starts
   feeling crowded, and as the reason RAM grows if you never tidy up. */
const MAX_PANES = 8;
export let PREFS = { sort: 'recent', group: 'none', layout: 'columns', archiveStops: true, pinsTop: true, collapsed: {} };
export function setPrefs(v) { PREFS = v; return v; }
export let ARCHIVE_VIEW = false;
export function setArchiveView(v) { ARCHIVE_VIEW = v; return v; }
export let FOCUSED = null;          // which pane the cursor is in
export function setFocused(v) { FOCUSED = v; return v; }
