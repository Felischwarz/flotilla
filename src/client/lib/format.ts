/** "4m", "3h", "2d": how long ago, short enough for a list row. */
export function ago(t: number) {
  if (!t) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  return m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}
export const gigabytes = (bytes: number) => (bytes / 1024 ** 3).toFixed(1) + ' GB';
export const percent = (fraction?: number) => (fraction == null ? '—' : Math.round(fraction * 100) + '%');
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
