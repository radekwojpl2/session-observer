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
const number = (box, activity) => box.querySelector(`[data-home-state="${activity}"] b`).textContent;
const runningCount = box => box.querySelector('.mc-running .hcount').textContent;

test('the header and Running count the same agents, and the header says how many work', () => {
  const box = openHome([working('one'), idle('two'), idle('three')]).draw();
  assert.match(header(box), /^3 agents running · /);
  assert.deepEqual([number(box, 'needsYou'), number(box, 'working'), number(box, 'yourTurn'), number(box, 'idle')], ['0', '1', '0', '2']);
  assert.equal(runningCount(box), '3');
});

test('a quiet open agent whose turn runs is still working, not idle; with no open agent known it is inactive', () => {
  const page = openHome([idle('two', { busy: true })]);
  assert.deepEqual([number(page.draw(), 'working'), number(page.box, 'idle')], ['1', '0']);
  page.setSessions([closed('two', { busy: true })]);
  assert.equal(page.run("sessionActivity(state.sessions.get('two'))"), 'inactive');
});

test('an agent known to be closed is inactive at once, though its last event is recent and its turn or a wait never ended', () => {
  const wait = { key: 'k1', kind: 'permission', tool: 'Bash', text: 'npm test', since: ago(5000) };
  const page = openHome([working('one'), working('two', { agentOpen: false, agentGone: true }), working('three', { agentOpen: false, agentGone: true, needsYou: [wait] })]);
  const box = page.draw();
  assert.match(header(box), /^1 agent running · /);
  assert.deepEqual([number(box, 'needsYou'), number(box, 'working')], ['0', '1']);
  assert.equal(page.run("sessionActivity(state.sessions.get('two'))"), 'inactive');
  assert.equal(page.run("sessionActivity(state.sessions.get('three'))"), 'inactive');
});

test('a quiet open agent that asks nothing is idle, for as long as it is quiet', () => {
  const page = openHome([idle('two')]);
  const box = page.draw();
  assert.equal(box.querySelector('.mc-state').textContent, 'idle · 2h');
  assert.match(box.querySelector('.mc-tile').getAttribute('class'), /act-idle/);
  assert.ok(box.querySelector('.hneeds-empty'));
  assert.deepEqual([number(box, 'needsYou'), number(box, 'working')], ['0', '0']);
});

test('a quiet session with no open agent is inactive: not in Running and not counted', () => {
  const page = openHome([working('one'), closed('two')]);
  const box = page.draw();
  assert.match(header(box), /^1 agent running · /);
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
  assert.match(header(box), /^2 agents running/);
  assert.equal(runningCount(box), '1 of 2');
});

test('when none can be shown, Running stays and says "0 of 2"; where no window can ever be shown, it has cards', () => {
  const page = openHome([working('one'), idle('two')]);
  page.run("state.canPictureWindows = true; state.agent = 'codex'");
  const box = page.draw();
  assert.match(header(box), /^2 agents running/);
  assert.equal(runningCount(box), '0 of 2');
  assert.equal(box.querySelectorAll('.mc-tile').length, 0);
  assert.match(box.querySelector('.mc-none').textContent, /filters hide them/);
  page.run('state.canPictureWindows = false'); // Linux
  page.run("state.agent = ''");
  assert.equal(page.draw().querySelectorAll('.ac').length, 2);
  page.run('state.canPictureWindows = true');
  page.setSessions([]);
  assert.equal(page.draw().querySelector('.mc-running'), null);
});

test('the timeline ends an idle agent\'s bar when it went quiet, not now', () => {
  const page = openHome([idle('two')]);
  page.draw();
  assert.ok(page.run("(now => sessionSpanMs(state.sessions.get('two'), now).end < now - 3600e3)(Date.now())"));
  assert.equal(page.box.querySelector('.htl-end'), null);
});
