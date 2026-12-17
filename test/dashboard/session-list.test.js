'use strict';
// The sessions list (server/dashboard/features/sessions/render.js), run in a sandbox: it stays still while sessions
// come and go. Each folder has its heading, also when it is the only one, and the folders keep their places (A–Z).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_RENDER_JS = path.join(__dirname, '../../server/dashboard/features/sessions/render.js');

function listSandbox(sessions, sessionOrder = 'started') {
  const context = vm.createContext({
    TEXT: { noProject: '(no folder)' },
    state: { sessions: new Map(sessions.map(session => [session.id, session])), sessionOrder, scope: '__all__' },
    DEFAULT_AGENT: 'claude', ALL_SESSIONS: '__all__',
    rangeCutoffIso: () => null, isAgentShown: () => true, sessionMatchesSearch: () => true, sessionMatchesTag: () => true,
    escapeHtml: text => String(text), stripTags: text => String(text ?? ''), baseName: folder => (folder ? folder.split(/[\\/]/).pop() : ''),
  });
  vm.runInContext(fs.readFileSync(SESSIONS_RENDER_JS, 'utf8'), context, { filename: 'sessions/render.js' });
  context.sessionCardHtml = session => `[${session.id}]`; // (the card itself is not what these tests look at)
  return context;
}

let clock = Date.parse('2026-12-15T10:00:00Z');
const session = (id, cwd, extra = {}) => ({ id, cwd, title: id, started: new Date((clock += 60000)).toISOString(), last: new Date(clock).toISOString(), ...extra });
const order = context => Array.from(context.visibleSessions(), each => each.id); // (an array of this realm, not the sandbox's)
const listOf = context => context.sessionListHtml(context.visibleSessions(), {}).replace(/<div class="sgrp"[^>]*>([^<]*) <span>\d+<\/span><\/div>/g, '#$1 ');

const older = [session('a1', 'D:\\git\\app'), session('o1', 'D:\\git\\observer'), session('a2', 'D:\\git\\app'), session('o2', 'D:\\git\\observer')];

test('the folders are A–Z, and the newest session starts first in each', () => {
  assert.deepEqual(order(listSandbox(older)), ['a2', 'a1', 'o2', 'o1']);
});

test('a new session in another folder moves no other folder', () => {
  const before = order(listSandbox(older));
  const after = order(listSandbox([...older, session('a3', 'D:\\git\\app')]));
  assert.deepEqual(after, ['a3', 'a2', 'a1', 'o2', 'o1'], 'the observer folder stays below app, as before');
  assert.deepEqual(after.filter(id => id.startsWith('o')), before.filter(id => id.startsWith('o')));
});

test('a folder that comes and goes adds and removes its own heading, and nothing else', () => {
  const one = listOf(listSandbox(older.filter(each => each.id.startsWith('o'))));
  assert.equal(one, '#observer [o2][o1]', 'the only folder has its heading too');
  const withNew = listOf(listSandbox([...older.filter(each => each.id.startsWith('o')), session('n1', 'C:\\work\\new-folder')]));
  assert.equal(withNew, '#new-folder [n1]#observer [o2][o1]');
  assert.equal(listOf(listSandbox(older.filter(each => each.id.startsWith('o')))), one, 'after it is deleted, the list is as before');
});

test('pins come first in their folder; a session with no folder comes last', () => {
  const sessions = [...older, session('p1', 'D:\\git\\observer', { pinned: true, started: '2026-01-01T00:00:00Z' }), session('x1', null)];
  assert.deepEqual(order(listSandbox(sessions)), ['a2', 'a1', 'p1', 'o2', 'o1', 'x1']);
});

test('"last activity" orders the sessions inside each folder only', () => {
  const sessions = older.map(each => ({ ...each }));
  sessions.find(each => each.id === 'o1').last = '2026-12-15T23:00:00Z'; // the oldest observer session works now
  assert.deepEqual(order(listSandbox(sessions, 'activity')), ['a2', 'a1', 'o1', 'o2']);
});

test('a saved order that no longer exists ("project") lists as "newest started"', () => {
  assert.deepEqual(order(listSandbox(older, 'project')), order(listSandbox(older, 'started')));
});
