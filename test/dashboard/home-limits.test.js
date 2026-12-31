// Home's line about the usage limits (features/limits): only when one is nearly full or reached, and it opens Limits.
// Run with `node --test test/dashboard/home-limits.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, HOUR_MS } = require('./home-page.js');

const limit = (id, usedPercent, more = {}) => ({ agent: 'claude', provider: 'anthropic', id, windowMinutes: null, usedPercent, reached: false,
  resetsAt: new Date(Date.now() + 2.5 * HOUR_MS).toISOString(), source: 'statusLine', readAt: new Date().toISOString(), ...more });
function lineWith(limits) {
  const page = openHome([homeSession('one')]);
  page.run(`limitsView.limits = ${JSON.stringify(limits)}`);
  return page.draw().querySelector('[data-home-limits]');
}

test('while all limits are low, or were reset, Home has no line about them', () => {
  assert.equal(lineWith(null), null);
  assert.equal(lineWith([limit('5h', 74.9), limit('7d', null)]), null);
  assert.equal(lineWith([limit('5h', 95, { resetsAt: new Date(Date.now() - 1000).toISOString() })]), null);
});

test('from 75% it names the fullest limit, with its reset time, and says how many more there are', () => {
  assert.match(lineWith([limit('5h', 75)]).textContent, /Claude Code · 5 hours · 75% used · resets in 2h (?:29|30)m/);
  const line = lineWith([limit('5h', 80), limit('7d', 92), limit('5h', null, { agent: 'codex', reached: true })]).textContent;
  assert.match(line, /Codex · 5 hours · Reached · resets in[^]*and 2 more/, 'a reached one comes first');
});
