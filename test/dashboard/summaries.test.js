// What a session does, as the optional model sums it up (features/summaries/render.js): the line on a Running tile and
// the Overview's card, as plain text (a summary holds what a model read in the session, so it never runs as HTML), an
// older one dimmed, and nothing for a session with no summary. The dashboard's scripts are plain browser scripts, so
// this evaluates the ones the summary reads in the page's order.
// Run with `node --test test/dashboard/summaries.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/icons.js', 'building-blocks/format.js',
  'features/overview/render/page.js', 'features/summaries/render.js',
];
const { summaryLineHtml, summaryCardHtml } = new Function(SCRIPTS.map(source).join('\n') + '\nreturn { summaryLineHtml, summaryCardHtml };')();

const summary = fields => ({ turn: 3, now: 'Fixing the cart', goal: 'A cart page', done: 'The page.', open: '', model: 'small-model', at: new Date().toISOString(), ...fields });

test('no summary: no line and no card, as before the model', () => {
  assert.equal(summaryLineHtml({ turns: 2, modelSummary: null }), '');
  assert.equal(summaryCardHtml({ turns: 2, modelSummary: null }), '');
});

test('the text shows as text: a tag in it does not run', () => {
  const session = { turns: 3, modelSummary: summary({ now: '<script>alert(1)</script>', goal: '<img src=x onerror=alert(1)>' }) };
  for (const html of [summaryLineHtml(session), summaryCardHtml(session)]) {
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('<img'));
    assert.match(html, /&lt;script&gt;/);
  }
});

test('the card lists the parts, nothing open says so, and names the model and turn', () => {
  const html = summaryCardHtml({ turns: 3, modelSummary: summary() });
  assert.match(html, /<dt>Goal<\/dt><dd>A cart page<\/dd>/);
  assert.match(html, /<dt>Open<\/dt><dd>Nothing open<\/dd>/);
  assert.match(html, /turn 3 · small-model/);
});

test('a summary of an older turn is dimmed, and the card says the newer turn waits', () => {
  assert.match(summaryLineHtml({ turns: 4, modelSummary: summary() }), /class="sum-now older"/);
  assert.match(summaryLineHtml({ turns: 3, modelSummary: summary() }), /class="sum-now"/);
  assert.match(summaryCardHtml({ turns: 4, modelSummary: summary() }), /turn 4 waits for its summary/);
});
