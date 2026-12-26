'use strict';
// The sessions the page loads when it opens (loadSessions in app/data.js), with the server's answers stubbed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPTS = ['building-blocks/json-guards.js', 'building-blocks/server-answers.js', 'app/data.js']
  .map(file => fs.readFileSync(path.join(__dirname, '../../server/dashboard', file), 'utf8')).join('\n');
const HISTORY = { loadedFrom: '2026-12-01', olderDays: 2, loadDays: 7 };

// answers: URL → what it answers; one that is not named fails with a status of 500
async function loaded(answers) {
  const state = { sessions: new Map(), history: { loadedFrom: null, olderDays: 0 } };
  const nothing = () => {};
  const context = vm.createContext({
    state, setAgents: nothing, renderAgentColors: nothing, renderAgentFilterOptions: nothing, checkAlerts: nothing,
    fetch: async url => ({ ok: url in answers, status: url in answers ? 200 : 500, json: async () => answers[url] ?? { error: 'it broke' } }),
  });
  await vm.runInContext(`${SCRIPTS}\nloadSessions()`, context);
  return state;
}

test('the page loads the sessions and the history', async () => {
  const state = await loaded({ '/api/sessions': [{ id: 's1' }], '/api/history': HISTORY, '/api/agents': [] });
  assert.deepEqual([...state.sessions.keys()], ['s1']);
  assert.deepEqual(state.history, HISTORY);
});

test('the sessions show when only the history fails, which stays as it was', async () => {
  const state = await loaded({ '/api/sessions': [{ id: 's1' }], '/api/agents': [] });
  assert.deepEqual([...state.sessions.keys()], ['s1']);
  assert.equal(state.history.olderDays, 0);
});
