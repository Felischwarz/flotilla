import test from 'node:test';
import assert from 'node:assert/strict';
import { md } from './markdown.ts';

test('a fenced code block renders as <pre>, not as its placeholder', () => {
  const html = md('Here is the plan:\n\n```ts\nconst a = 1 < 2;\n```\n\nDone.');
  assert.match(html, /<pre><span class="lang">ts<\/span><code>const a = 1 &lt; 2;<\/code><\/pre>/);
  assert.doesNotMatch(html, /F0/);
  assert.match(html, /<p>Done\.<\/p>/);
});

test('two code blocks keep their order', () => {
  const html = md('```\none\n```\ntext\n```\ntwo\n```');
  assert.ok(html.indexOf('one') < html.indexOf('two'));
  assert.equal(html.match(/<pre>/g)?.length, 2);
});
