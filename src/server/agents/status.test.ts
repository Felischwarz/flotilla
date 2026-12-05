import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Agent } from '../../shared/agent.ts';
import { UiStateStore } from '../state/ui-state.ts';
import { mergeAndRankAgents } from './discovery.ts';
import { statusOf } from './status.ts';
import { StatusTracker } from './tracker.ts';

const baseAgent = (over: Partial<Agent> = {}): Agent => ({
  id: 'a1b2c3d4',
  sessionId: 'sess-1',
  state: 'idle',
  stateLive: false,
  tempo: null,
  detail: null,
  intent: null,
  cwd: '/work/app',
  template: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  output: null,
  kind: 'background',
  pid: null,
  processStatus: null,
  waitingFor: null,
  name: 'demo',
  alive: false,
  ...over,
});

test('statusOf prioritizes waiting/failed over working/done/stopped/idle', () => {
  assert.equal(statusOf(baseAgent({ waitingFor: 'permission', state: 'working', alive: true })), 'needs');
  assert.equal(statusOf(baseAgent({ processStatus: 'waiting' })), 'needs');
  assert.equal(statusOf(baseAgent({ state: 'failed' })), 'failed');
  assert.equal(statusOf(baseAgent({ state: 'blocked', stateLive: true, alive: true })), 'needs');
  assert.equal(statusOf(baseAgent({ state: 'working', processStatus: 'busy', alive: true })), 'working');
  assert.equal(statusOf(baseAgent({ state: 'done' })), 'done');
  assert.equal(statusOf(baseAgent({ state: 'stopped' })), 'stopped');
  assert.equal(statusOf(baseAgent()), 'idle');
});

test('mergeAndRankAgents merges job and live records and ranks waiting agents first', () => {
  const jobs = [
    {
      id: 'aaaa1111',
      state: 'done',
      tempo: null,
      detail: 'finished',
      intent: null,
      sessionId: 's1',
      cwd: '/repo',
      template: null,
      shells: 0,
      inflight: 0,
      monitors: 0,
      wakeAt: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      output: null,
      onBedrock: false,
    },
    {
      id: 'bbbb2222',
      state: 'working',
      tempo: 'active',
      detail: null,
      intent: null,
      sessionId: 's2',
      cwd: '/repo',
      template: null,
      shells: 0,
      inflight: 0,
      monitors: 0,
      wakeAt: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      output: null,
      onBedrock: false,
    },
  ];
  const live = [{ id: 'bbbb2222', pid: 99, status: 'waiting', waitingFor: 'question', name: 'needs-me' }];

  const merged = mergeAndRankAgents(jobs, live);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'bbbb2222');
  assert.equal(merged[0].alive, true);
  assert.equal(merged[0].name, 'needs-me');
  assert.equal(merged[1].id, 'aaaa1111');
});

test('StatusTracker.attachView is read-only while sync records unread transitions and unarchives', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'flotilla-tracker-'));
  try {
    const store = new UiStateStore(dir);
    const tracker = new StatusTracker(store);

    const first = [baseAgent({ id: 'a1b2c3d4', state: 'working', processStatus: 'busy', alive: true })];
    await tracker.sync(first);
    assert.equal(first[0].status, 'working');
    assert.equal(first[0].unread, false);

    // Reading after completion without sync should not mutate unread state
    const readOnly = [baseAgent({ id: 'a1b2c3d4', state: 'done', alive: false })];
    await tracker.attachView(readOnly);
    assert.equal(readOnly[0].status, 'done');
    assert.equal(readOnly[0].unread, false);

    // Explicit sync records the transition and marks unread
    const synced = [baseAgent({ id: 'a1b2c3d4', state: 'done', alive: false })];
    await tracker.sync(synced);
    assert.equal(synced[0].status, 'done');
    assert.equal(synced[0].unread, true);

    // Archiving then waking up into working unarchives automatically on sync
    await store.setArchived('a1b2c3d4', true);
    const resumed = [baseAgent({ id: 'a1b2c3d4', state: 'working', processStatus: 'busy', alive: true })];
    await tracker.sync(resumed);
    assert.equal(resumed[0].archived, false);

    store.stop();
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
