import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPtyResize, parsePtyResize, parsePtyServerMessage } from './protocol.ts';

test('PTY server control messages distinguish started, exit, fatal, and plain terminal output', () => {
  assert.deepEqual(
    parsePtyServerMessage(JSON.stringify({ t: 'started', cmd: 'claude attach abcd1234', pid: 42 })),
    { t: 'started', cmd: 'claude attach abcd1234', pid: 42 },
  );
  assert.deepEqual(parsePtyServerMessage(JSON.stringify({ t: 'exit', code: 0 })), { t: 'exit', code: 0 });
  assert.deepEqual(parsePtyServerMessage(JSON.stringify({ t: 'fatal', msg: 'boom' })), { t: 'fatal', msg: 'boom' });
  assert.equal(parsePtyServerMessage('hello world'), null);
  assert.equal(parsePtyServerMessage('{"t":"unknown"}'), null);
});

test('PTY resize messages round-trip and reject invalid sizes', () => {
  assert.deepEqual(parsePtyResize(formatPtyResize(120, 40)), { cols: 120, rows: 40 });
  assert.equal(parsePtyResize('plain input'), null);
  assert.equal(parsePtyResize('\x00resize:0,20'), null);
});
