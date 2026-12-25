'use strict';
// Details with no turn picked: the turns to pick from (features/details/render/panel.js).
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

test('with no turn picked, Details lists the turns, the latest first, and says which one waits', () => {
  const page = openSession([['UserPromptSubmit', { prompt: 'first & more' }], ['Stop'], ['UserPromptSubmit', { prompt: 'second' }], ['PreToolUse', { tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'ls' } }]],
    { busy: true, needsYou: [{ kind: 'permission', tool: 'Bash', text: 'ls', since: ago(1000) }] });
  page.run('renderDetails()');
  const rows = page.document.getElementById('detail').querySelectorAll('.dturn');
  assert.deepEqual(rows.map(row => row.querySelector('.dturn-name').textContent), ['second', 'first & more']);
  assert.deepEqual(rows.map(row => row.querySelector('.dturn-n').textContent), ['2', '1']);
  assert.match(rows[0].querySelector('.dturn-facts').textContent, /needs you · 1 tool/);
});
