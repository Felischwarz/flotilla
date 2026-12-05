import type { BudgetSummary, RuntimeEntry } from '../shared/types.ts';

interface Runtime {
  id: string;
  label: string;
  models: string[];
  needsKey: boolean;
  anthropicApi?: boolean;
  note?: string;
  bearer?: boolean;
  baseUrl?: string;
  aliases?: Record<string, string>;
  autoCompactWindow?: number;
  bedrock?: boolean;
  defaultRegion?: string;
}

export interface SettingsOpts { apiKey?: string; keyFile?: string; model?: string; effort?: string; region?: string; profilePrefix?: string }

interface Settings { env: Record<string, string | undefined>; apiKeyHelper?: string }

export const RUNTIMES: Record<string, Runtime> = {
  claude: {
    id: 'claude',
    label: 'Claude',

    models: ['opus', 'sonnet', 'haiku', 'fable'],
    needsKey: false,
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',

    models: ['deepseek-v4-pro', 'deepseek-v4-flash'],
    needsKey: true,

    bearer: true,
    baseUrl: 'https://api.deepseek.com/anthropic',

    aliases: {
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'deepseek-v4-pro',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-v4-pro',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-v4-flash',
      CLAUDE_CODE_SUBAGENT_MODEL: 'deepseek-v4-flash',
    },

    autoCompactWindow: 786432,
  },
  'claude-api': {
    id: 'claude-api',
    label: 'Claude API',

    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1'],
    needsKey: true,

    baseUrl: 'https://api.anthropic.com',

    aliases: {
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-5-5',
      CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-5-5',
    },

    anthropicApi: true,
  },
  bedrock: {
    id: 'bedrock',
    label: 'Claude · AWS',

    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1'],
    needsKey: true,

    bedrock: true,

    defaultRegion: 'us-east-1',
    aliases: {
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-5-5',
      CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-5-5',
    },

    note: 'Runs on Amazon Bedrock — a Claude model, billed to your AWS account.',
  },
};

export function bedrockPrefixFor(region: string = ''): string {
  if (region.startsWith('us-gov-')) return 'us-gov';
  if (region.startsWith('us-')) return 'us';
  if (region.startsWith('eu-')) return 'eu';
  if (region.startsWith('ap-')) return 'apac';
  return 'global';
}

const REGION_RE = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const PREFIXES = ['us', 'eu', 'apac', 'jp', 'au', 'global'];

export const DEFAULT_RUNTIME = 'claude';

export const DEFAULT_EFFORT = 'medium';

export function runtimeOf(id: string): Runtime {
  return RUNTIMES[id] || RUNTIMES[DEFAULT_RUNTIME];
}

export function runtimeCatalogue(haveKey: Record<string, boolean> = {}, budgets: Record<string, BudgetSummary | null> = {}): RuntimeEntry[] {
  return Object.values(RUNTIMES).map((r) => {

    const set = budgets[r.id];
    const b = set && set.limitUsd > 0 ? set : null;
    const keyMissing = r.needsKey && !haveKey[r.id];
    return {
      id: r.id,
      label: r.label,
      models: r.models,
      anthropicApi: r.anthropicApi === true,
      note: r.note || '',
      budget: b ? { limitUsd: b.limitUsd, spentUsd: b.spentUsd, pct: b.pct, exhausted: b.exhausted } : null,
      ready: !keyMissing && !b?.exhausted,
      reason: keyMissing
        ? `No API key — add it to ~/.flotilla/${r.id}.json as "apiKey".`
        : b?.exhausted ? `Budget exhausted ($${b.spentUsd.toFixed(2)} of $${b.limitUsd.toFixed(2)}) — raise the limit in ~/.flotilla/${r.id}-budget.json.` : '',
    };
  });
}

export function settingsFor(runtimeId: string, { apiKey = '', keyFile = '', model = '', effort = '', region = '', profilePrefix = '' }: SettingsOpts = {}): Settings | null {
  const r = RUNTIMES[runtimeId];
  if (!r || !r.needsKey) return null;
  if (!apiKey) throw new Error(`${r.label}: no API key`);

  const chosen = r.models.includes(model) ? model : r.models[0];
  if (r.bedrock) return bedrockSettings(r, { apiKey, chosen, effort, region, profilePrefix });
  const settings: Settings = {
    env: {
      ANTHROPIC_BASE_URL: r.baseUrl,
      ANTHROPIC_MODEL: chosen,
      ...r.aliases,
    },
  };
  if (r.bearer) {

    settings.env.ANTHROPIC_AUTH_TOKEN = apiKey;
  } else {

    if (!keyFile) throw new Error(`${r.label}: apiKeyHelper needs a key file path`);
    settings.apiKeyHelper =
      `node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).apiKey)' ${JSON.stringify(keyFile)}`;
  }
  if (r.autoCompactWindow) settings.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(r.autoCompactWindow);

  if (!effort) settings.env.CLAUDE_CODE_EFFORT_LEVEL = DEFAULT_EFFORT;
  return settings;
}

function bedrockSettings(r: Runtime, { apiKey, chosen, effort, region, profilePrefix }: { apiKey: string; chosen: string; effort: string; region: string; profilePrefix: string }): Settings {
  const env: Settings['env'] = {
    CLAUDE_CODE_USE_BEDROCK: '1',
    AWS_REGION: REGION_RE.test(region) ? region : r.defaultRegion,
    AWS_BEARER_TOKEN_BEDROCK: apiKey,
    ANTHROPIC_MODEL: chosen,
    ...r.aliases,
  };

  if (PREFIXES.includes(profilePrefix)) env.ANTHROPIC_BEDROCK_REGION_PREFIX = profilePrefix;
  if (!effort) env.CLAUDE_CODE_EFFORT_LEVEL = DEFAULT_EFFORT;
  return { env };
}

export function agentIdFromDispatch(stdout: string = ''): string | null {
  const plain = String(stdout).replace(/\[[0-9;]*m/g, '');
  const m = /backgrounded[^\n]*?\b([0-9a-f]{6,16})\b/i.exec(plain);
  return m ? m[1] : null;
}
