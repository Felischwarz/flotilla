import type { UiState } from './types.ts';

type Bag = Record<string, unknown>;

const move = (bag: Bag, from: string, to: string) => {
  if (bag[from] === undefined) return;
  if (bag[to] === undefined) bag[to] = bag[from];
  delete bag[from];
};
const moveInEach = (entries: unknown, from: string, to: string) => {
  if (!entries || typeof entries !== 'object') return;
  for (const entry of Object.values(entries)) if (entry && typeof entry === 'object') move(entry as Bag, from, to);
};

export function renameLegacyUiState(saved: Bag): Partial<UiState> {
  move(saved, 'lanes', 'statuses');
  move(saved, 'laneAt', 'statusAt');
  move(saved, 'laneRule', 'statusRule');
  moveInEach(saved.unread, 'lane', 'status');
  moveInEach(saved.autoStopped, 'lane', 'status');
  return saved;
}

export function renameLegacyPushConfig(saved: Bag) {
  move(saved, 'lanes', 'statuses');
  return saved;
}
