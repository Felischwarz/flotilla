import type { RuntimeEntry } from './types.ts';
import { META } from './state.ts';

/* The runtime list comes from the server (see runtimes.mjs). The fallback is
   deliberately the native one only: inventing a provider entry here is exactly
   the second copy that file exists to prevent — it would offer DeepSeek in the
   dropdown on a machine where the server never heard of it. */
/* the fallback below has no anthropicApi, note or budget: only the server's entries carry them */
type RuntimeView = Omit<RuntimeEntry, 'anthropicApi' | 'note' | 'budget'> & Partial<Pick<RuntimeEntry, 'anthropicApi' | 'note' | 'budget'>>;
export const RUNTIMES = (): RuntimeView[] => (META.runtimes?.length ? META.runtimes : [{ id: 'claude', label: 'Claude', models: ['opus', 'sonnet', 'haiku', 'fable'], ready: true, reason: '' }]);
export const runtimeById = (id: string | undefined): RuntimeView => RUNTIMES().find((r) => r.id === id) || RUNTIMES()[0];

/* The runtime you CHOSE last is the suggestion for the next pane. A default
   that snaps back on every new pane is not a default but a trap: the choice
   looks made, because you made it once. */
export const lastRuntime = () => {
  try { const v = localStorage.getItem('fleet.runtime'); if (v && runtimeById(v)?.ready) return v; } catch {}
  return META.defaultRuntime || 'claude';
};
export const rememberRuntime = (id: string) => { try { localStorage.setItem('fleet.runtime', id); } catch {} };
