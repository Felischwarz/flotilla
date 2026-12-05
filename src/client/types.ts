import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';

export type { Activity, Agent, AskQuestion, Block, BudgetSummary, CommandResult, ComposeConfig, Lane, Layout, LayoutColumn, LayoutPane, Meta, RuntimeEntry, TranscriptEvent, WorkspaceInfo } from '../shared/types.ts';

/** What the page remembers about how you like the list. Posted whole to /api/prefs. */
export interface Prefs {
  sort: string;
  group: string;
  layout: string;
  archiveStops: boolean;
  pinsTop: boolean;
  collapsed: Record<string, boolean>;
  answersOnly?: boolean;
}

export type PaneTab = 'chat' | 'timeline' | 'intent';

/** The live half of one open pane: its DOM nodes and what it is in the middle
 *  of. There are three kinds of pane — an agent, a draft of a new agent, and a
 *  terminal in a pane of its own — and each fills in only the part it uses, so
 *  everything past `root` is optional. */
export interface PaneState {
  root: HTMLElement;

  // an agent pane and a compose pane
  head?: HTMLElement;
  body?: HTMLElement;
  draft?: HTMLTextAreaElement;
  hint?: HTMLElement;

  // a compose pane
  compose?: boolean;
  startBtn?: HTMLButtonElement;

  // a terminal pane
  host?: HTMLElement;
  empty?: HTMLElement;
  paint?: () => void;

  // an agent pane: its nodes
  tabs?: HTMLElement;
  foot?: HTMLElement;
  termWrap?: HTMLElement;
  termTitle?: HTMLElement;
  termHost?: HTMLElement;
  selModel?: HTMLSelectElement;
  selEffort?: HTMLSelectElement;
  rtBadge?: HTMLElement;
  navPos?: HTMLElement;
  navUp?: HTMLButtonElement;
  navDown?: HTMLButtonElement;
  insertBtn?: HTMLButtonElement;
  sendBtn?: HTMLButtonElement;
  jumpEl?: HTMLElement | null;

  // an agent pane: the conversation
  tab?: PaneTab;
  tailSession?: string | null;
  tailOffset?: number;
  tailing?: boolean;
  loading?: boolean;
  seen?: Set<string>;
  lastEventTs?: number;
  onScreen?: boolean;
  headSig?: string | null;
  footLane?: string;
  foundT?: ReturnType<typeof setTimeout>;

  // an agent pane: jumping through your own prompts, and the draft's history
  navIdx?: number | null;
  navTop?: number | null;
  history?: string[];
  histIdx?: number | null;
  histStash?: string | null;
  replacing?: boolean;

  // an agent pane: its terminal
  term?: Terminal | null;
  fit?: FitAddon;
  ws?: WebSocket | null;
  wsOpenAt?: number;
  termUp?: boolean;
  termWait?: Promise<boolean> | null;
  opening?: boolean;
  wantFocus?: boolean;
  prewarmed?: boolean;
  armed?: boolean;
  sending?: boolean;
}
