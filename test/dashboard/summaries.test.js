// What a session does, as the optional model sums it up (features/summaries/render.js): the line on a Running tile, the
// Overview's card (progress while a turn runs, the result once it ends) and the turns' names, as plain text (a summary
// holds what a model read in the session, so it never runs as HTML), an older one dimmed, and nothing for a session
// with no summary. The dashboard's scripts are plain browser scripts, so this evaluates the ones the summary reads in
// the page's order.
// Run with `node --test test/dashboard/summaries.test.js`.
'use strict';
const vm = require('vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/json-guards.js', 'building-blocks/icons.js', 'building-blocks/format.js',
  'features/overview/render/page.js', 'features/summaries/render.js',
];
const state = { sessions: new Map() };
const { summaryLineHtml, summaryCardHtml, turnNameOf } = vm.compileFunction(SCRIPTS.map(source).join('\n') + '\nreturn { summaryLineHtml, summaryCardHtml, turnNameOf };', ['state'])(state);

const at = new Date().toISOString();
const result = fields => ({ turn: 3, at, outcome: 'finished', line: 'Fixed the cart total', about: 'The person asked for a cart. It works.', ...fields });
const progress = fields => ({ turn: 3, at, headline: 'Running the cart tests', task: 'Fix the cart', steps: [{ text: 'Read the code', now: false }, { text: 'Run the tests', now: true }], ...fields });
const summed = (session, parts) => ({ turns: 3, busy: false, ...session, modelSummary: { model: 'small-model', result: null, progress: null, turns: [], ...parts } });

test('no summary: no line and no card, as before the model', () => {
  assert.equal(summaryLineHtml({ turns: 2, modelSummary: null }), '');
  assert.equal(summaryCardHtml({ turns: 2, modelSummary: null }), '');
  assert.equal(summaryLineHtml(summed({}, {})), '');
});

test('the text shows as text: a tag in it does not run', () => {
  const tag = '<script>alert(1)</script>';
  for (const session of [summed({}, { result: result({ line: tag, about: '<img src=x onerror=alert(1)>' }) }), summed({ busy: true }, { progress: progress({ headline: tag, task: tag, steps: [{ text: tag, now: true }] }) })]) {
    for (const html of [summaryLineHtml(session), summaryCardHtml(session)]) {
      assert.ok(!html.includes('<script>'));
      assert.ok(!html.includes('<img'));
      assert.match(html, /&lt;script&gt;/);
    }
  }
});

test('a turn that ended: the line and the card say what the session got done, or that it stopped', () => {
  const session = summed({}, { result: result() });
  assert.match(summaryLineHtml(session), /<b class="sum-label">Finished:<\/b> Fixed the cart total/);
  const card = summaryCardHtml(session);
  assert.match(card, /The person asked for a cart\. It works\./);
  assert.match(card, /turn 3 · small-model/);
  assert.match(summaryLineHtml(summed({}, { result: result({ outcome: 'stopped' }) })), /<b class="sum-label stopped">Stopped:<\/b>/);
});

test('a turn that runs: what the agent does now, its task and steps; the result before it below', () => {
  const session = summed({ busy: true, turns: 4 }, { result: result(), progress: progress({ turn: 4 }) });
  assert.match(summaryLineHtml(session), /class="sum-now live"/);
  assert.match(summaryLineHtml(session), /Running the cart tests/);
  const card = summaryCardHtml(session);
  assert.match(card, /<p class="sum-task"><span>Asked:<\/span> Fix the cart<\/p>/);
  assert.match(card, /<li class="done" data-item="0"><span aria-hidden="true">✓<\/span>Read the code<\/li><li class="now" data-item="1"><span aria-hidden="true">→<\/span>Run the tests<\/li>/);
  assert.match(card, /Before this turn[\s\S]*Fixed the cart total/);
});

test('progress of an older turn is not shown; a result of an older turn is dimmed, and the card says the newer turn waits', () => {
  const waiting = summed({ busy: true, turns: 4 }, { result: result(), progress: progress() });
  assert.match(summaryLineHtml(waiting), /class="sum-now older"/);
  assert.doesNotMatch(summaryCardHtml(waiting), /Running the cart tests/);
  assert.match(summaryCardHtml(waiting), /turn 4 waits for its summary/);
  assert.match(summaryLineHtml(summed({}, { result: result() })), /class="sum-now"/);
  assert.equal(summaryLineHtml(summed({ busy: false }, { progress: progress() })), '', 'progress of a turn that ended');
});

test('a turn the model named: found by its prompt time', () => {
  state.sessions.set('s1', summed({ id: 's1' }, { turns: [{ promptAt: '2026-12-16T10:00:00.000Z', name: 'Fixed the cart total' }] }));
  const turn = (ts, prompt = 'fix it') => ({ sessionId: 's1', prompt, events: [{ event: 'UserPromptSubmit', ts }] });
  assert.equal(turnNameOf(turn('2026-12-16T10:00:00.000Z')), 'Fixed the cart total');
  assert.equal(turnNameOf(turn('2026-12-16T11:00:00.000Z')), '');
  assert.equal(turnNameOf({ ...turn('2026-12-16T10:00:00.000Z'), prompt: null }), '');
  assert.equal(turnNameOf({ ...turn('2026-12-16T10:00:00.000Z'), sessionId: 'other' }), '');
});
