'use strict';
// What the search box matches in a session (server/dashboard/features/filters/model.js), run in a sandbox: the session
// list, Home and Usage all ask it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SEARCH = path.join(__dirname, '../../server/dashboard/features/filters/model.js');

function searchSandbox(searchText = '') {
  const context = vm.createContext({ state: { searchText } });
  vm.runInContext(fs.readFileSync(SEARCH, 'utf8'), context, { filename: 'filters/model.js' });
  return context;
}

// a session its agent named: its title is the agent's name, its first prompt kept beside it
const named = {
  id: '24c202de-7849', cwd: 'D:\\git\\session-observer', agentType: null,
  title: 'Session-observer issue 237', agentTitle: 'Session-observer issue 237', firstPrompt: 'lets start working on this issue',
};

test("a search finds a session by its agent's name and by its first prompt", () => {
  const { sessionMatchesSearch } = searchSandbox();
  assert.equal(sessionMatchesSearch(named, 'issue 237'), true);
  assert.equal(sessionMatchesSearch(named, 'start working'), true, 'the first prompt is no longer in the title, but still found');
  assert.equal(sessionMatchesSearch(named, 'session-observer'), true, 'the folder');
  assert.equal(sessionMatchesSearch(named, '24c202de'), true, 'the id');
  assert.equal(sessionMatchesSearch(named, 'guardian'), false);
});

test('the search text comes from the search box, and none matches every session', () => {
  assert.equal(searchSandbox('start working').sessionMatchesSearch(named), true);
  assert.equal(searchSandbox('guardian').sessionMatchesSearch(named), false);
  assert.equal(searchSandbox('').sessionMatchesSearch({ id: 'bare' }), true);
});

test('a session with no names or folder yet is matched by its id, without errors', () => {
  const { sessionMatchesSearch } = searchSandbox();
  assert.equal(sessionMatchesSearch({ id: 'abc123', title: null, firstPrompt: null, cwd: null }, 'abc'), true);
  assert.equal(sessionMatchesSearch({ id: 'abc123' }, 'null'), false, 'a missing field adds no text');
});
