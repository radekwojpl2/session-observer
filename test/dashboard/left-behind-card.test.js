// The Left behind card of a session's Overview (features/left-behind): what it shows of the scratchpad folder, the
// worktrees and the untracked files, when there is no card, and when it is read again; and the Left behind page. The dashboard's scripts are
// plain browser scripts, so this evaluates the ones they read in the page's order.
// Run with `node --test test/dashboard/left-behind-card.test.js`.
'use strict';
const vm = require('vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/json-guards.js', 'building-blocks/icons.js', 'building-blocks/format.js', 'building-blocks/server-answers.js',
  'features/overview/render/page.js', 'features/overview/render/lists.js', 'features/processes/model.js', 'features/processes/render.js', 'features/usage/render.js',
  'features/left-behind/model.js', 'features/left-behind/render.js', 'features/left-behind/page.js',
];
const FOLDER = { path: 'C:\\Temp\\<s>\\scratchpad', files: 312, bytes: 8.5 * 1024 ** 2, lastChange: new Date(Date.now() - 7 * 86400000).toISOString(), largest: [{ name: 'wt-old/', bytes: 4.9 * 1024 ** 2 }, { name: 'prompts.js', bytes: 10240 }] };

const NOTHING = { scratchpad: null, worktrees: [], untracked: { count: 0, files: [] } };
const NOTHING_AT_ALL = { scratchpads: [], worktrees: [] }; // of all sessions
const answerWith = fields => ({ ...NOTHING, ...fields });
const WORKTREE = { folder: 'D:\\git\\wt-<83>', branch: 'fix/route-gap', head: '1d74dee0000', changed: 0, notPushed: 0, sessions: ['s1'] };

// a page whose server gives `answer`; asked: the paths it was asked for
function newPage(answer, packages = [], running = { supported: true, sessions: [] }) {
  const asked = [];
  const answerTo = async url => { if (url.endsWith('/packages')) { if (packages instanceof Error) throw packages; return packages; } if (url === '/api/processes/left-running') return running; asked.push(url); if (answer instanceof Error) throw answer; return answer; };
  const page = vm.compileFunction(SCRIPTS.map(source).join('\n') + '\nreturn { leftBehindCardHtml, refreshLeftBehind, leftBehindView, loadLeftBehindPage, leftBehindViewHtml, storageLeftBehindHtml, allLeftBehindView };', ['fetch', 'markViewDirty', 'scheduleRender', 'state', 'sessionName'])(async url => { const body = await answerTo(url); return { ok: true, status: 200, json: async () => body }; }, () => {}, () => {}, { frozen: false, scope: 's1', sessions: new Map([['s1', { id: 's1', title: 'the <first> one' }]]) }, session => session.title);
  return { ...page, asked };
}
const settled = () => new Promise(resolve => setImmediate(resolve));
async function cardOf(answer, session = { id: 's1', scratchpad: FOLDER.path }) {
  const page = newPage(answer);
  page.refreshLeftBehind(session);
  await settled();
  return page.leftBehindCardHtml(session);
}

test('the folder, its files, size and last change, and its largest entries', async () => {
  const html = await cardOf(answerWith({ scratchpad: FOLDER }));
  assert.match(html, /Left behind/);
  assert.match(html, /312 files · 8\.5 MB · last change 7d ago/);
  assert.match(html, /C:\\Temp\\&lt;s&gt;\\scratchpad/);
  assert.match(html, /wt-old\/<\/span><span class="b">4\.9 MB/);
  assert.match(html, /prompts\.js<\/span><span class="b">10\.0 KB/);
  assert.doesNotMatch(html, /<button/);
});

test('nothing left, or only an empty folder: no card', async () => {
  assert.equal(await cardOf(NOTHING), '');
  assert.equal(await cardOf(answerWith({ scratchpad: { ...FOLDER, files: 0, bytes: 0, largest: [] } })), '');
});

test('a worktree: its folder, branch and state, with a warning for work that is in no other place', async () => {
  const session = { id: 'codex', scratchpad: null }; // any agent
  const card = fields => cardOf(answerWith({ worktrees: [{ ...WORKTREE, ...fields }] }), session);
  const clean = await card({});
  assert.match(clean, /wt-&lt;83&gt;<\/span> · branch fix\/route-gap · no changes/);
  assert.doesNotMatch(clean, /left-unsaved/);
  assert.match(await card({ changed: 3, notPushed: 1 }), /<span class="left-unsaved">3 changed files, 1 commit not pushed<\/span>/);
  assert.match(await card({ branch: null, changed: 1 }), /detached at 1d74dee · <span class="left-unsaved">1 changed file</);
  assert.match(await card({ changed: undefined, notPushed: undefined, error: 'bad <x>' }), /git could not read it: bad &lt;x&gt;/);
  assert.doesNotMatch(await card({ changed: 3 }), /<button/);
});

test('untracked files: the first ones by name, and how many more', async () => {
  const files = Array.from({ length: 10 }, (_, index) => ({ folder: 'D:\\git\\shop', path: `n<${index}>.tmp`, bytes: 1024 }));
  const html = await cardOf(answerWith({ untracked: { count: 60, files } }));
  assert.match(html, />n&lt;0&gt;\.tmp<\/span>, /);
  assert.match(html, /n&lt;7&gt;\.tmp<\/span> and 52 more · untracked, written by this session/);
  assert.doesNotMatch(html, /n&lt;8&gt;|<button/);
});

const PACKAGE = { id: 'npm:typescript', manager: 'npm', name: 'typescript', version: '5.0.0', confidence: 'high', uninstall: 'npm uninstall -g typescript', command: 'npm i -g <typescript>', ranAt: '2026-11-30T12:40:00.000Z', session: 's1', title: 'old <prompt>', kept: false };

test('packages: a card for them alone, with the uninstall command; not those you keep or that are probably yours', async () => {
  const cardWith = async packages => { const page = newPage(NOTHING, packages); page.refreshLeftBehind({ id: 's1' }); await settled(); return page.leftBehindCardHtml({ id: 's1' }); };
  const html = await cardWith([PACKAGE]);
  assert.match(html, /<b>typescript<\/b> 5\.0\.0/);
  assert.match(html, /left-sure high" title="Installed less than 30 minutes[^"]*">High</);
  assert.match(html, /data-left-copy="npm uninstall -g typescript"/);
  assert.match(html, /npm i -g &lt;typescript&gt;/);
  assert.match(html, /data-left-keep="npm:typescript"/);
  assert.equal(await cardWith([{ ...PACKAGE, kept: true }, { ...PACKAGE, confidence: 'yours' }]), '');
});

test('an Unknown package says why in its row', async () => {
  const page = newPage(NOTHING, [{ ...PACKAGE, manager: 'cargo', confidence: 'unknown', reason: 'noManager' }]);
  page.refreshLeftBehind({ id: 's1' });
  await settled();
  assert.match(page.leftBehindCardHtml({ id: 's1' }), /<div class="left-why">cargo was not found on this machine/);
});

// ---- the page
// the HTML of one of its sections
const sectionOf = (html, name) => new RegExp(`<section[^>]*data-left-section="${name}">[^]*?</section>`).exec(html)[0];
const open = async (...answers) => { const page = newPage(...answers); await page.loadLeftBehindPage(); return page; };

test('the page: its sections in order, what each says before it was read, and Storage\'s way to it', async () => {
  const page = newPage(NOTHING_AT_ALL);
  assert.match(page.leftBehindViewHtml(), /Reading the programs…[^]*Looking for what sessions left…[^]*Looking for packages/);
  const loading = page.loadLeftBehindPage();
  assert.match(page.leftBehindViewHtml(), /Checking…<\/span><button[^>]*data-left-check disabled/);
  await loading;
  const html = page.leftBehindViewHtml();
  assert.deepEqual([...html.matchAll(/data-left-section="(\w+)"/g)].map(match => match[1]), ['running', 'worktrees', 'packages', 'scratchpads']);
  assert.match(html, /checked at [^]*No agent left a program running\.[^]*left no worktrees\.[^]*No global package[^]*left no scratchpads\./);
  assert.match(page.storageLeftBehindHtml(), /data-left-page>Open Left behind</);
});

test('the page: programs that still run, with their session', async () => {
  const program = { pid: 7, depth: 0, isAgent: false, name: 'node', args: 'dev <server>', cpu: 3, memory: 1024 ** 2, started: null };
  const html = (await open(NOTHING_AT_ALL, [], { supported: true, sessions: [{ session: 's1', count: 2, programs: [program, { ...program, pid: 8 }] }] })).leftBehindViewHtml();
  const section = sectionOf(html, 'running');
  assert.match(section, /Still running<\/h3> <span class="un">2</);
  assert.match(section, /data-left-session="s1">the &lt;first&gt; one<[^]*dev &lt;server&gt;/);
  assert.match(sectionOf((await open(NOTHING_AT_ALL, [], { supported: false, sessions: [] })).leftBehindViewHtml(), 'running'), /Not available on this system/);
});

test('the page: worktrees with work that is in no other place first; the largest scratchpads, and the rest behind a button', async () => {
  const scratchpads = Array.from({ length: 10 }, (_, index) => ({ session: index ? 'gone-' + index : 's1', open: !index, last: new Date(Date.now() - 3 * 86400000).toISOString(), path: 'C:\\Temp\\' + index, files: 2, bytes: 1024 ** 2 }));
  const page = await open({ scratchpads, worktrees: [{ ...WORKTREE, folder: '/clean' }, { ...WORKTREE, folder: '/changed', changed: 3 }] });
  const html = page.leftBehindViewHtml(), worktrees = sectionOf(html, 'worktrees'), folders = sectionOf(html, 'scratchpads');
  assert.ok(worktrees.indexOf('/changed') < worktrees.indexOf('/clean'));
  assert.match(worktrees, /3 changed files<\/span> · <button[^>]*data-left-session="s1">the &lt;first&gt; one/);
  assert.match(html, /1 with work not saved elsewhere/);
  assert.match(folders, /10 · 10\.0 MB/);
  assert.match(folders, /the &lt;first&gt; one<\/button><\/span>\s*<span class="left-open">agent open</);
  assert.match(folders, /last active 3d ago/);
  assert.match(folders, /data-left-more="scratchpads" aria-expanded="false">and 2 more</);
  assert.doesNotMatch(folders, /gone-8/);
  page.allLeftBehindView.opened.add('scratchpads');
  assert.match(sectionOf(page.leftBehindViewHtml(), 'scratchpads'), /gone-9[^]*aria-expanded="true">Show less</);
});

test('the page: the packages of every session, and the hidden ones behind Show all', async () => {
  const page = await open(NOTHING_AT_ALL, [PACKAGE, { ...PACKAGE, id: 'cargo:rg', name: 'rg', session: 'not-loaded' }, { ...PACKAGE, id: 'npm:mine', name: 'mine', confidence: 'yours' }, { ...PACKAGE, id: 'npm:kept', name: 'kept', kept: true }]);
  const section = sectionOf(page.leftBehindViewHtml(), 'packages');
  assert.match(section, /Packages left installed<\/h3> <span class="un">2</);
  assert.match(section, /data-left-session="s1">the &lt;first&gt; one</);
  assert.match(section, /data-left-session="not-loaded" title="Older days[^"]*">old &lt;prompt&gt;</, 'a session that is not loaded: its link loads it');
  assert.match(section, /Show all: 2 more/);
  assert.doesNotMatch(section, /<b>mine|<b>kept/);
  page.allLeftBehindView.opened.add('packages');
  assert.match(sectionOf(page.leftBehindViewHtml(), 'packages'), /<b>mine<[^]*Probably yours[^]*<b>kept<[^]*data-kept="1">Do not keep</);
});

test('the page: a part that could not be read says so, and the others show', async () => {
  const html = (await open(new Error('no <disk>'), [PACKAGE])).leftBehindViewHtml();
  assert.match(sectionOf(html, 'worktrees'), /no &lt;disk&gt;/);
  assert.match(sectionOf(html, 'packages'), /<b>typescript</);
  assert.match(sectionOf((await open(NOTHING_AT_ALL, new Error('no <log>'))).leftBehindViewHtml(), 'packages'), /no &lt;log&gt;/);
});

test('a very large folder says more than', async () => {
  assert.match(await cardOf(answerWith({ scratchpad: { ...FOLDER, files: 100000, moreFiles: true, largest: [] } })), /more than 100,000 files · more than 8\.5 MB/);
});

test('a folder that cannot be measured says why', async () => {
  assert.match(await cardOf(new Error('server <error>')), /server &lt;error&gt;/);
});

test('measured once per session, not on each draw, and again after a while', async () => {
  const page = newPage(answerWith({ scratchpad: FOLDER })), first = { id: 's1', scratchpad: 'x' }, second = { id: 's2', scratchpad: 'y' };
  for (let draw = 0; draw < 3; draw++) { page.refreshLeftBehind(first); await settled(); }
  assert.deepEqual(page.asked, ['/api/sessions/s1/left-behind']);
  assert.equal(page.leftBehindCardHtml(second), '', 'never the folder of another session');
  page.leftBehindView.measuredAt -= 61000;
  page.refreshLeftBehind(first); await settled();
  page.refreshLeftBehind(second); await settled();
  assert.deepEqual(page.asked.slice(1), ['/api/sessions/s1/left-behind', '/api/sessions/s2/left-behind']);
});
