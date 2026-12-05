import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTranscript } from './parser.ts';

test('parseTranscript parses user prompts, skips metadata, and extracts plans and questions', () => {
  const lines = [
    JSON.stringify({ type: 'queue-operation', operation: 'enqueue' }),
    JSON.stringify({ type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:00Z', message: { content: 'Fix the bug' } }),
    JSON.stringify({
      type: 'user',
      uuid: 'u2',
      message: { content: '<local-command-stdout>ok</local-command-stdout>' },
    }),
    JSON.stringify({
      type: 'assistant',
      uuid: 'a1',
      message: {
        model: 'claude-sonnet-5-5',
        content: [
          { type: 'text', text: 'Here is the plan.' },
          { type: 'tool_use', id: 't1', name: 'ExitPlanMode', input: { plan: '1. Fix\n2. Test' } },
          {
            type: 'tool_use',
            id: 't2',
            name: 'AskUserQuestion',
            input: {
              questions: [
                {
                  question: 'Which DB?',
                  header: 'DB',
                  options: [{ label: 'Postgres', description: 'Primary' }],
                },
              ],
            },
          },
        ],
      },
    }),
  ].join('\n');

  const events = parseTranscript(lines);
  assert.equal(events.length, 3);
  assert.equal(events[0].role, 'user');
  assert.equal(events[0].prompt, true);
  assert.equal(events[1].role, 'user');
  assert.equal(events[1].prompt, false);
  assert.equal(events[2].role, 'assistant');
  const toolBlocks = events[2].blocks.filter((b) => b.t === 'tool_use');
  assert.equal(toolBlocks.length, 2);
  assert.equal(toolBlocks[0].plan, '1. Fix\n2. Test');
  assert.equal(toolBlocks[1].ask?.[0].q, 'Which DB?');
});
