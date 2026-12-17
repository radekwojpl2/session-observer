// Home counts running agents once: a session that did not end and whose agent is open, or that had an event in the last
// 30 minutes. The header and the Running section agree on it, and an open agent that went quiet is idle.
// Run with `node --test test/dashboard/home-count.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago, MINUTE_MS, HOUR_MS } = require('./home-page.js');

const working = (id, fields) => homeSession(id, { busy: true, ...fields });
const idle = (id, fields) => homeSession(id, { last: ago(2 * HOUR_MS + MINUTE_MS), ...fields });
const closed = (id, fields) => idle(id, { agentOpen: false, canFocus: false, canPicture: false, ...fields });
const header = box => box.querySelector('.vhead-sub').textContent;
const runningCount = box => box.querySelector('.mc-running .hcount').textContent;

test('the header and Running count the same agents, and the header says how many work', () => {
  const box = openHome([working('one'), idle('two'), idle('three')]).draw();
  assert.match(header(box), /^3 agents running, 1 working · /);
  assert.equal(runningCount(box), '3');
});

test('a quiet open agent is idle, for as long as it is quiet; it needs nobody', () => {
  const page = openHome([idle('two', { busy: true, needsYou: [{ kind: 'question', text: 'Which one?', since: ago(2 * HOUR_MS) }] })]);
  const box = page.draw();
  assert.equal(box.querySelector('.mc-state').textContent, 'idle · 2h');
  assert.match(box.querySelector('.mc-tile').getAttribute('class'), /act-idle/);
  assert.ok(box.querySelector('.hneeds-empty'));
  assert.doesNotMatch(header(box), /working|waiting/);
  assert.equal(page.run('newAlerts([...state.sessions.values()]).concat(newAlerts([...state.sessions.values()])).length'), 0);
});

test('a quiet session with no open agent is inactive: not in Running and not counted', () => {
  const page = openHome([working('one'), closed('two')]);
  const box = page.draw();
  assert.match(header(box), /^1 agent running, 1 working · /);
  assert.equal(runningCount(box), '1');
  assert.equal(box.querySelectorAll('.mc-tile').length, 1);
  assert.equal(page.run("sessionActivity(state.sessions.get('two'))"), 'inactive');
});

test('a filter hides an agent: the header counts them all, Running says "2 of 3"', () => {
  const page = openHome([working('one'), idle('two'), idle('three', { agent: 'codex' })]);
  page.run("state.agent = 'claude'");
  const box = page.draw();
  assert.match(header(box), /^3 agents running/);
  assert.equal(runningCount(box), '2 of 3');
  page.run("state.agent = ''; state.searchText = 'three'");
  assert.equal(runningCount(page.draw()), '1 of 3');
});

test('an agent whose window cannot be shown is counted and left out of the tiles', () => {
  const box = openHome([working('one'), working('two', { canFocus: false, canPicture: false, agentOpen: false })]).draw();
  assert.match(header(box), /^2 agents running, 2 working/);
  assert.equal(runningCount(box), '1 of 2');
});

test('when none can be shown, Running stays and says "0 of 2", but not where no window can ever be shown', () => {
  const page = openHome([working('one'), idle('two')]);
  page.run("state.canPictureWindows = true; state.agent = 'codex'");
  const box = page.draw();
  assert.match(header(box), /^2 agents running/);
  assert.equal(runningCount(box), '0 of 2');
  assert.equal(box.querySelectorAll('.mc-tile').length, 0);
  assert.match(box.querySelector('.mc-none').textContent, /filters hide them/);
  page.run('state.canPictureWindows = false'); // Linux
  assert.equal(page.draw().querySelector('.mc-running'), null);
  page.run("state.canPictureWindows = true; state.agent = ''");
  page.setSessions([]);
  assert.equal(page.draw().querySelector('.mc-running'), null);
});

test('the timeline ends an idle agent\'s bar when it went quiet, not now', () => {
  const page = openHome([idle('two')]);
  page.draw();
  assert.ok(page.run("(now => sessionSpanMs(state.sessions.get('two'), now).end < now - 3600e3)(Date.now())"));
  assert.equal(page.box.querySelector('.htl-end'), null);
});
