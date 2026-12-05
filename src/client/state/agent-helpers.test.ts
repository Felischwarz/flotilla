import assert from 'node:assert/strict';
import test from 'node:test';
import type { Agent } from '../../shared/agent.ts';
import { groupAgents, mustAnswerInTerminal, nextNeedingAttention } from './agent-helpers.ts';

const agent = (id: string, over: Partial<Agent> = {}) =>
  ({ id, sessionId: id, name: id, kind: 'background', status: 'idle', ...over }) as Agent;

test('groups come most urgent first, a failed agent counts as needing you, archived and interactive are skipped', () => {
  const groups = groupAgents([
    agent('d', { status: 'done' }),
    agent('n', { status: 'needs' }),
    agent('w', { status: 'working' }),
    agent('f', { status: 'failed' }),
    agent('gone', { status: 'needs', archived: true }),
    agent('cli', { kind: 'interactive' }),
  ]);
  assert.deepEqual(groups.map((g) => g.id), ['needs', 'working', 'done']);
  assert.deepEqual(groups[0].agents.map((a) => a.id).sort(), ['f', 'n']);
});

test('search needs every word, and a missing field never matches the word "null"', () => {
  const list = [agent('a', { name: 'rate limit', cwd: '/work/api' }), agent('b', { name: 'upload', cwd: null })];
  assert.deepEqual(groupAgents(list, 'limit api').flatMap((g) => g.agents.map((a) => a.id)), ['a']);
  assert.equal(groupAgents(list, 'null').length, 0);
});

test('the queue walks A, B, C and wraps, instead of bouncing between the first two', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => agent(id, { status: 'needs' }));
  const agentsInListOrder = [a, b, c, agent('z', { status: 'done' })];
  assert.equal(nextNeedingAttention(agentsInListOrder, a)?.id, 'b');
  assert.equal(nextNeedingAttention(agentsInListOrder, b)?.id, 'c');
  assert.equal(nextNeedingAttention(agentsInListOrder, c)?.id, 'a');
  assert.equal(nextNeedingAttention([a], a), null);
});

test('anything an agent is blocked on is answered in the terminal, except a stall, which wants a nudge', () => {
  assert.equal(mustAnswerInTerminal(agent('p', { waitingFor: 'permission: Bash(rm -rf x)' })), true);
  assert.equal(mustAnswerInTerminal(agent('q', { waitingFor: 'question: which database?' })), true);
  assert.equal(
    mustAnswerInTerminal(agent('s', { waitingFor: 'stalled: a background result arrived but never woke it.' })),
    false,
  );
  assert.equal(mustAnswerInTerminal(agent('n')), false);
});
