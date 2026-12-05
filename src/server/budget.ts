interface Price { in: number; out: number; cacheRead: number }

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
}

interface TranscriptLine {
  message?: { id?: string; model?: string; usage?: Usage };
  requestId?: string;
  uuid?: string;
}

interface CostRec { cost?: number; lastId?: string; lastCost?: number }

export const PRICES: Record<string, Price> = {
  'claude-fable-5-1': { in: 10, out: 50, cacheRead: 0.25 },
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.2 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cacheRead: 0.01 },
};
const WORST = PRICES['claude-fable-5-1'];

export const BUDGET_DEFAULTS: Record<string, number> = {
  limitUsd: 0,           // 0 = no budget configured: count, never block
  alertStepPct: 10,      // notify at 10, 20, 30 … %
  priceMultiplier: 1.1,  // regional inference profiles cost 10 % more on Bedrock
  spentOffsetUsd: 0,     // spend that happened outside this machine's transcripts
};

export function priceOf(model: string = ''): Price {
  const m = String(model).toLowerCase();
  const key = Object.keys(PRICES).sort((a, b) => b.length - a.length).find((k) => m.includes(k));
  return key ? PRICES[key] : WORST;
}

export function costOf(model: string | undefined, u: Usage | null = {}, multiplier = 1): number {
  if (!u) return 0;
  let p = priceOf(model);
  const cc = u.cache_creation || {};
  const w1h = cc.ephemeral_1h_input_tokens || 0;

  const w5m = (cc.ephemeral_5m_input_tokens ?? 0) || Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
  const input = u.input_tokens || 0;
  const read = u.cache_read_input_tokens || 0;
  if (p === PRICES['claude-haiku-5-5'] && input + read + w5m + w1h > 100_000) p = { in: 0.5, out: 2.5, cacheRead: 0.05 };
  const usd = (input * p.in + w5m * p.in * 1.25 + w1h * p.in * 2 + read * p.cacheRead + (u.output_tokens || 0) * p.out) / 1e6;
  return usd * (multiplier || 1);
}

export function scanCost(text: string, rec: CostRec, multiplier = 1): CostRec {
  rec.cost ||= 0;
  for (const line of String(text).split('\n')) {
    if (!line.includes('"output_tokens"')) continue;
    let d: TranscriptLine; try { d = JSON.parse(line); } catch { continue; }
    const m = d.message;
    if (!m?.usage || m.model === '<synthetic>') continue;
    const id = m.id || d.requestId || d.uuid;
    const c = costOf(m.model, m.usage, multiplier);
    if (id && id === rec.lastId) {
      const last = rec.lastCost;
      if (last !== undefined && c > last) { rec.cost += c - last; rec.lastCost = c; }
    } else {
      rec.cost += c; rec.lastId = id; rec.lastCost = c;
    }
  }
  return rec;
}

export function stepsCrossed(fromPct: number, toPct: number, step: number): number[] {
  if (!(step > 0)) return [];
  const out = [];
  for (let s = (Math.floor(fromPct / step) + 1) * step; s <= Math.min(toPct, 100); s += step) out.push(s);
  return out;
}
