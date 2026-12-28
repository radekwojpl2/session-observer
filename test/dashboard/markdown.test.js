'use strict';
// The dashboard's markdown renderer (server/dashboard/building-blocks/markdown.js): what agents write, made readable,
// and nothing but its own tags let through.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
for (const file of ['building-blocks/format.js', 'building-blocks/markdown.js']) {
  const source = fs.readFileSync(path.join(__dirname, '../../server/dashboard', file), 'utf8');
  // format.js reads its units and decimal sign from the chosen language at load
  vm.runInContext(file.endsWith('format.js') ? `const TEXT = { units: {}, decimalSeparator: '.' };\n${source}` : source, context, { filename: file });
}
const markdown = text => vm.runInContext(`markdownHtml(${JSON.stringify(text)})`, context);

test('paragraphs, headings, and inline code, bold, italic and links', () => {
  assert.equal(markdown('# Plan\n\nRun `npm test` **first**, then *check*.\nSee [docs](https://x.y).'),
    '<div class="md-h md-h1">Plan</div><p>Run <code>npm test</code> <b>first</b>, then <i>check</i>.<br>See <u title="https://x.y">docs</u>.</p>');
});

test('bullet and numbered lists, with nested and wrapped items', () => {
  assert.equal(markdown('- one\n  - nested\n- two\n  carried on\n\n1. first\n2. second'),
    '<ul><li>one<ul><li>nested</li></ul></li><li>two carried on</li></ul><ol><li>first</li><li>second</li></ol>');
});

test('a numbered list keeps the numbers the agent wrote', () => {
  assert.equal(markdown('1. a\n\n2. b\n\n3. c'), '<ol><li>a</li><li>b</li><li>c</li></ol>', 'empty lines between the items');
  assert.equal(markdown('1. a\n   - x\n   - y\n2. b'), '<ol><li>a<ul><li>x</li><li>y</li></ul></li><li>b</li></ol>', 'bullets inside do not count');
  assert.equal(markdown('1. a\n\n```\nx\n```\n\n2. b'), '<ol><li>a</li></ol><pre>x</pre><ol start="2"><li>b</li></ol>', 'code between the items');
  assert.equal(markdown('1. a\n3. c'), '<ol><li>a</li><li value="3">c</li></ol>', 'a number left out');
  assert.equal(markdown('1. a\n1. b'), '<ol><li>a</li><li>b</li></ol>', 'the same number again counts on');
  assert.equal(markdown('- a\n    1. x\n  - y\n- b'), '<ul><li>a<ol><li>x</li></ol><ul><li>y</li></ul></li><li>b</li></ul>', 'back to a depth between two');
  assert.equal(markdown('1. a\n\ntext'), '<ol><li>a</li></ol><p>text</p>');
});

test('very deep quotes and lists do not end the page', () => {
  const quote = markdown('>'.repeat(50000) + ' deep');
  assert.equal(quote.match(/<blockquote>/g).length, 8);
  assert.ok(quote.includes('<p>deep</p>'));
  const list = markdown(Array.from({ length: 3000 }, (_, depth) => ' '.repeat(depth * 2) + '- x').join('\n'));
  assert.equal(list.match(/<ul>/g).length, 8);
  assert.equal(list.match(/<li>/g).length, 3000);
  assert.equal(list.match(/<\/li>/g).length, 3000);
});

test('fenced code is kept as it is, and escaped', () => {
  assert.equal(markdown('```js\nif (a < b) **x**\n```\nafter'), '<pre>if (a &lt; b) **x**</pre><p>after</p>');
});

test('tables, quotes and rules', () => {
  assert.equal(markdown('| a | b |\n|---|:-:|\n| 1 | `2` |'),
    '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><code>2</code></td></tr></tbody></table>');
  assert.equal(markdown('> quoted **bold**\n\n---'), '<blockquote><p>quoted <b>bold</b></p></blockquote><hr>');
});

test('HTML in the text is shown as text, never run', () => {
  const html = markdown('<img src=x onerror=alert(1)> and [x](javascript:alert(1)) <script>');
  assert.ok(!/<img|<script/.test(html), html);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('href'), 'links are shown as text, not followed');
});
