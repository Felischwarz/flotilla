export interface AskOption {
  label: string;
  desc: string;
}

export interface AskQuestion {
  q: string;
  header: string;
  multi: boolean;
  options: AskOption[];
}

export type Block =
  | { t: 'text'; text: string }
  | { t: 'thinking'; text: string }
  | { t: 'tool_use'; id: string | null; name: string; input: string; ask?: AskQuestion[] | null; plan?: string | null }
  | { t: 'tool_result'; isError: boolean; forId: string | null; text: string }
  | { t: 'image' };

export interface TokenUsage {
  in: number;
  out: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface TranscriptEvent {
  role: 'user' | 'assistant' | 'system' | 'summary';
  uuid: string | null;
  ts: string | null;
  blocks: Block[];
  sidechain?: boolean;
  prompt?: boolean;
  model?: string | null;
  usage?: TokenUsage;
}
