import test from 'node:test';
import assert from 'node:assert/strict';
import { renameLegacyPushConfig, renameLegacyUiState } from './legacy-names.ts';

test('state saved before the rename loads under the new names', () => {
  const saved = renameLegacyUiState({
    lanes: { a: 'done' }, laneAt: { a: 5 }, laneRule: 2,
    unread: { a: { at: 1, lane: 'done' } }, autoStopped: { b: { at: 2, lane: 'needs', bytes: null } }, pinned: { a: 9 },
  });
  assert.deepEqual(saved, {
    statuses: { a: 'done' }, statusAt: { a: 5 }, statusRule: 2,
    unread: { a: { at: 1, status: 'done' } }, autoStopped: { b: { at: 2, status: 'needs', bytes: null } }, pinned: { a: 9 },
  });
});

test('state already under the new names is left alone, and a new name wins over an old one', () => {
  assert.deepEqual(renameLegacyUiState({ statuses: { a: 'done' }, lanes: { a: 'idle' } }), { statuses: { a: 'done' } });
  assert.deepEqual(renameLegacyPushConfig({ lanes: { done: false }, topic: 't' }), { statuses: { done: false }, topic: 't' });
});
