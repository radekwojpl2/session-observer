'use strict';
// The sessions list (server/dashboard/features/sessions/render.js), run in a sandbox: it stays still while sessions
// come and go. Each folder has its heading, also when it is the only one, and the folders keep their places (A–Z). The
// project filter (features/filters/model.js) shows one folder.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSIONS_RENDER_JS = path.join(__dirname, '../../server/dashboard/features/sessions/render.js');
const FILTERS_MODEL_JS = path.join(__dirname, '../../server/dashboard/features/filters/model.js');

function listSandbox(sessions, sessionOrder = 'started', { project = '', scope = '__all__' } = {}) {
  const context = vm.createContext({
    TEXT: { noProject: '(no folder)', collapse: 'Collapse', home: { needsYou: 'Needs you', more: n => `+${n} more` }, missionControl: { running: 'Running' } },
    state: { sessions: new Map(sessions.map(session => [session.id, session])), sessionOrder, scope, project },
    DEFAULT_AGENT: 'claude', ALL_SESSIONS: '__all__', filtersActive: () => !!project, tagFilterHtml: () => '',
    waitsOf: each => each.waits || [], isSessionRunning: each => !!each.running,
    rangeCutoffIso: () => null, isAgentShown: () => true, sessionMatchesTag: () => true,
    escapeHtml: text => String(text), stripTags: text => String(text ?? ''), baseName: folder => (folder ? folder.split(/[\\/]/).pop() : ''),
  });
  vm.runInContext(fs.readFileSync(FILTERS_MODEL_JS, 'utf8'), context, { filename: 'filters/model.js' });
  context.sessionMatchesSearch = () => true;
  vm.runInContext(fs.readFileSync(SESSIONS_RENDER_JS, 'utf8'), context, { filename: 'sessions/render.js' });
  context.sessionCardHtml = session => `[${session.id}]`; // (the card itself is not what these tests look at)
  return context;
}

let clock = Date.parse('2026-12-15T10:00:00Z');
const session = (id, cwd, extra = {}) => ({ id, cwd, title: id, started: new Date((clock += 60000)).toISOString(), last: new Date(clock).toISOString(), ...extra });
const order = context => Array.from(context.visibleSessions(), each => each.id); // (an array of this realm, not the sandbox's)
const listOf = context => context.sessionListHtml(context.visibleSessions(), {}).replace(/<div class="sgrp[^>]*>([^<]*) <span>\d+<\/span><\/div>/g, '#$1 ');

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

// ---- what needs you, what runs, then the folders

test('what needs you comes first, the longest waiting at the top, then what runs; the rest stays in its folder', () => {
  const sessions = [...older, session('r2', 'D:\\git\\observer', { running: true }), session('r1', 'D:\\git\\app', { running: true }),
    session('w1', 'D:\\git\\app', { running: true, waits: [{ since: '2026-12-15T12:05:00Z' }] }), session('w2', 'D:\\git\\observer', { running: true, waits: [{ since: '2026-12-15T12:00:00Z' }] })];
  assert.equal(listOf(listSandbox(sessions)), '#Needs you [w2][w1]#Running [r1][r2]#app [a2][a1]#observer [o2][o1]');
  sessions.find(each => each.id === 'r2').last = '2026-12-15T23:00:00Z';
  assert.deepEqual(order(listSandbox(sessions, 'activity')).slice(0, 4), ['w2', 'w1', 'r1', 'r2'], 'work moves none of them');
});

const many = [1, 2, 3, 4, 5, 6].map(n => session('m' + n, 'D:\\git\\app'));
const listed = context => Array.from(context.listedSessions(), each => each.id);

test('a folder folds its older sessions, and J / K skip them; the pins and the open one stay', () => {
  const context = listSandbox(many);
  assert.deepEqual(listed(context), ['m6', 'm5', 'm4']);
  assert.match(listOf(context), /\+3 more/);
  assert.deepEqual(listed(listSandbox(many, 'started', { scope: 'm1' })), ['m6', 'm5', 'm4', 'm1']);
  assert.deepEqual(listed(listSandbox(many.map(each => ({ ...each, pinned: each.id === 'm1' })))), ['m1', 'm6', 'm5', 'm4']);
  vm.runInContext("foldersShownWhole.add('D:\\\\git\\\\app')", context);
  assert.equal(listed(context).length, 6);
  assert.match(listOf(context), /Collapse/);
});

test('nothing is folded for a single session, or with a filter on', () => {
  assert.equal(listed(listSandbox(many.slice(0, 4))).length, 4);
  assert.equal(listed(listSandbox(many, 'started', { project: 'D:\\git\\app' })).length, 6);
});

// ---- the project filter

const projects = [session('s1', 'D:\\git\\shop'), session('b1', 'D:\\git\\blog'), session('s2', 'D:\\git\\shop\\'), session('w1', 'D:\\work\\shop'), session('x1', null)];
const choices = context => Array.from(context.projectChoices([...context.state.sessions.values()], context.state.project), ({ value, label }) => `${label}=${value}`);

test('a project shows only its own sessions; D:\\git\\shop and D:\\git\\shop\\ are one project', () => {
  assert.deepEqual(order(listSandbox(projects, 'started', { project: 'D:\\git\\shop' })), ['s2', 's1']);
  assert.equal(listOf(listSandbox(projects, 'started', { project: 'D:\\git\\shop' })), '#shop [s2][s1]', 'one heading');
  assert.deepEqual(order(listSandbox(projects, 'started', { project: ':none' })), ['x1']);
  assert.deepEqual(order(listSandbox(projects)), ['b1', 's2', 's1', 'w1', 'x1'], 'no project picked: all of them');
});

test('the open session stays in the list when it is from another project', () => {
  assert.deepEqual(order(listSandbox(projects, 'started', { project: 'D:\\git\\shop', scope: 'b1' })), ['b1', 's2', 's1']);
});

test('the choices: A–Z, two folders of one name with their path, no folder last', () => {
  assert.deepEqual(choices(listSandbox(projects)), ['blog=D:\\git\\blog', 'shop — D:\\git\\shop=D:\\git\\shop', 'shop — D:\\work\\shop=D:\\work\\shop', '(no folder)=:none']);
  assert.equal(vm.runInContext('seesSeveralProjects()', listSandbox(projects)), true);
  assert.equal(vm.runInContext('seesSeveralProjects()', listSandbox(projects.slice(0, 1))), false, 'one project: no filter');
  assert.deepEqual(Array.from(vm.runInContext("[projectKeyOf('/'), projectKeyOf('C:\\\\'), projectKeyOf('/a/b//')]", listSandbox([]))), ['/', 'C:\\', '/a/b'], 'a root keeps its separator');
});

test('an event of a session the page does not have yet is in the project of its own folder', () => {
  const context = listSandbox(projects, 'started', { project: 'D:\\git\\shop' });
  const shown = event => vm.runInContext('isEventProjectShown', context)(event);
  assert.equal(shown({ session_id: 's1', data: {} }), true, 'a loaded session: its project');
  assert.equal(shown({ session_id: 'b1', data: { cwd: 'D:\\git\\shop' } }), false, 'a loaded session: not the folder of the event');
  assert.equal(shown({ session_id: 'new', data: { cwd: 'D:\\git\\shop\\' } }), true, 'a new session in the project');
  assert.equal(shown({ session_id: 'new', data: { cwd: 'D:\\git\\blog' } }), false, 'a new session in another project');
  assert.equal(shown({ session_id: 'new', data: {} }), false, 'a new session with no folder said: in none');
});

test('a project picked that no loaded session is from stays a choice', () => {
  assert.deepEqual(choices(listSandbox(projects.slice(0, 1), 'started', { project: 'D:\\git\\gone' })), ['gone=D:\\git\\gone', 'shop=D:\\git\\shop']);
});
