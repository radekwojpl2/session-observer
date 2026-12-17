// Home by project: Running and the timeline show the projects A–Z under headings that collapse, each section on its own.
// A collapsed project still says what needs you, and no picture or text of its agents is asked for.
// Run with `node --test test/dashboard/home-projects.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago } = require('./home-page.js');

const permission = { kind: 'permission', tool: 'Bash', text: 'npm test', since: ago(1000) };
const shop = (id, fields) => homeSession(id, { cwd: 'D:\\git\\shop', ...fields });
const blog = (id, fields) => homeSession(id, { cwd: 'D:\\git\\blog', ...fields });
// [heading, its tiles' sessions…] of each project in Running, as they stand
const runningProjects = box => box.querySelectorAll('.mc-proj').map(project =>
  [project.querySelector('.proj-name').textContent, ...project.querySelectorAll('.mc-tile').map(tile => tile.getAttribute('data-item'))]);
const headingOf = (box, className, path) => box.querySelectorAll(`.${className}`).find(head => head.dataset.homeProject === path);

test('the tiles stand under their project, the projects A–Z whatever their agents do', () => {
  const page = openHome([shop('s1', { started: ago(9000) }), shop('s2', { started: ago(99000) }), blog('b1', { last: ago(60000) })]);
  assert.deepEqual(runningProjects(page.draw()), [['blog', 'b1'], ['shop', 's2', 's1']]);
  page.setSessions([shop('s1', { started: ago(9000), needsYou: [permission] }), shop('s2', { started: ago(99000) }), blog('b1')]);
  const box = page.draw();
  assert.deepEqual(runningProjects(box), [['blog', 'b1'], ['shop', 's1', 's2']]);
  assert.equal(headingOf(box, 'mc-proj-head', 'D:\\git\\shop').querySelector('.proj-need').textContent, '1 needs you');
  assert.equal(headingOf(box, 'mc-proj-head', 'D:\\git\\blog').querySelector('.proj-need'), null);
  assert.deepEqual(box.querySelectorAll('.htl-proj').map(head => head.querySelector('.proj-name').textContent), ['blog', 'shop']);
});

test('one folder written two ways is one project; no folder stands last', () => {
  const box = openHome([homeSession('n1', { cwd: null }), shop('s1'), homeSession('s2', { cwd: 'D:\\git\\shop\\' }), homeSession('z1', { cwd: '/home/me/zoo' })]).draw();
  assert.deepEqual(runningProjects(box).map(([name, ...tiles]) => [name, tiles.length]), [['shop', 2], ['zoo', 1], ['(no folder)', 1]]);
});

test('two folders with one name show their paths, others do not', () => {
  const box = openHome([shop('s1'), homeSession('s2', { cwd: 'D:\\work\\shop' }), blog('b1')]).draw();
  for (const className of ['mc-proj-head', 'htl-proj']) {
    assert.deepEqual(box.querySelectorAll(`.${className}`).map(head => head.querySelector('.proj-path')?.textContent), [undefined, 'D:\\git\\shop', 'D:\\work\\shop']);
  }
});

test('a project collapses in one section only, and stays collapsed after a reload', () => {
  const sessions = [shop('s1'), shop('s2', { needsYou: [permission] }), blog('b1')];
  for (const [section, className, other] of [['running', 'mc-proj-head', 'htl-proj'], ['sessions', 'htl-proj', 'mc-proj-head']]) {
    const page = openHome(sessions);
    page.draw();
    page.run('toggleHomeProject')(section, 'D:\\git\\shop');
    for (const box of [page.draw(), openHome(sessions, { store: page.store }).draw()]) {
      const shut = headingOf(box, className, 'D:\\git\\shop');
      assert.equal(shut.getAttribute('aria-expanded'), 'false');
      assert.match(shut.textContent, /1 needs you/);
      assert.equal(headingOf(box, other, 'D:\\git\\shop').getAttribute('aria-expanded'), 'true');
      const ids = box.querySelectorAll(section === 'running' ? '.mc-tile' : '.htl-sess').map(row => row.getAttribute('data-item'));
      assert.deepEqual(ids, ['b1']);
    }
    page.run('toggleHomeProject')(section, 'D:\\git\\shop');
    assert.equal(headingOf(page.draw(), className, 'D:\\git\\shop').getAttribute('aria-expanded'), 'true');
  }
});

test('no picture and no text of a collapsed project is asked for', async () => {
  for (const mode of ['picture', 'text']) {
    const page = openHome([shop('s1'), blog('b1')], { store: { 'so.missionControlMode': mode, 'so.homeProjects': JSON.stringify(['running D:\\git\\shop']) } });
    page.draw();
    await new Promise(setImmediate);
    await page.run('refreshScreenPictures()');
    assert.ok(page.requests.some(url => url.includes('/b1/')), mode);
    assert.ok(!page.requests.some(url => url.includes('/s1/')), mode);
  }
});

test('a saved setting that is not a list collapses nothing', () => {
  assert.equal(openHome([shop('s1')], { store: { 'so.homeProjects': '{"a":1}' } }).draw().querySelectorAll('.mc-tile').length, 1);
  assert.equal(openHome([shop('s1')], { store: { 'so.homeProjects': 'nonsense' } }).draw().querySelectorAll('.mc-tile').length, 1);
});
