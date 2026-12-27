'use strict';
// The Overview (features/overview): its numbers, the turns chart and the tool groups.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago, MINUTE_MS } = require('./home-page.js');

// a page on session "one", with these events as its log
function openSession(events, fields = {}) {
  const page = openHome([homeSession('one', fields)]);
  page.run('addTestEvents = list => { state.events = list; state.scope = "one"; allTurns = buildTurns(state.events); }');
  page.run('addTestEvents')(events.map(([event, data = {}], index) => ({ seq: index + 1, ts: ago(MINUTE_MS - index * 1000), event, session_id: 'one', agent: 'claude', data })));
  return page;
}

const EVENTS = [['UserPromptSubmit', { prompt: 'go' }], ['PreToolUse', { tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'npm test' } }], ['PostToolUse', { tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'npm test' } }], ['Stop']];

test('the numbers that matter are large, the counts are one line under them', () => {
  const page = openSession(EVENTS, { turns: 1, toolCalls: 1, modelSteps: 2, toolMs: 1000, failures: 2 });
  page.document.getElementById('mid').innerHTML = page.run("sessionOverviewHtml(state.sessions.get('one'), '')").replace(/<svg[\s\S]*?<\/svg>/g, '');
  const mid = page.document.getElementById('mid');
  assert.deepEqual(mid.querySelectorAll('.tile .l').map(label => label.textContent), ['Duration', 'Cost (est.)', 'Context', 'Tokens', 'Problems']);
  assert.deepEqual(mid.querySelectorAll('.ofacts span').map(fact => fact.textContent), ['1 turn', '1 tool call (1.0s in tools)', '2 model steps']);
});

test('with few turns each bar says how long it ran; with many only the axis does', () => {
  const page = openSession(EVENTS);
  assert.equal(page.run("turnChartHtml(allTurns, 600, '')").match(/class="took"/g).length, 1);
  assert.ok(!page.run("turnChartHtml(Array.from({ length: 40 }, () => allTurns[0]), 600, '')").includes('class="took"'));
});

test('a tool group is a button, pressed while it filters', () => {
  const page = openSession(EVENTS);
  page.run("activity.countsByGroup = { shell: 1 }; state.group = 'shell'");
  assert.match(page.run('toolGroupCardsHtml()'), /<button type="button" class="bcard used sel" data-st="shell"[^>]*aria-pressed="true"/);
});
