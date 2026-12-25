'use strict';
// The Chat (features/chat/render.js): how replies read, and what its end says.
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

const PROMPT = ['UserPromptSubmit', { prompt: 'go' }];

test('a reply reads as it was written: lists and tables, and no tag of its own let through', () => {
  const html = openSession([PROMPT, ['ModelText', { msg_id: 'm', text: '- one\n- two\n\n| a |\n|---|\n| 1 |\n\n<img src=x>' }]]).run('chatViewHtml()');
  assert.ok(html.includes('<ul><li>one</li><li>two</li></ul>') && html.includes('<table>') && !html.includes('<img'), html);
});

test('its end says that the session waits for you, not that the agent works', () => {
  assert.match(openSession([PROMPT], { busy: true }).run('chatViewHtml()'), /Claude Code is working/);
  const waiting = openSession([PROMPT], { busy: true, needsYou: [{ kind: 'permission', tool: 'Bash', text: 'ls', since: ago(1000) }] }).run('chatViewHtml()');
  assert.match(waiting, /ctyping need.*Permission to use Bash/);
  assert.ok(!waiting.includes('is working'));
});
