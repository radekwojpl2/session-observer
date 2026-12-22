// The Left behind card of a session's Overview (features/left-behind): what it shows of the scratchpad folder, the
// worktrees and the untracked files, when there is no card, and when it is read again; and the section in Storage. The dashboard's scripts are plain browser scripts, so this
// evaluates the ones the card reads in the page's order.
// Run with `node --test test/dashboard/left-behind-card.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/icons.js', 'building-blocks/format.js',
  'features/overview/render/page.js', 'features/overview/render/lists.js', 'features/left-behind/model.js', 'features/left-behind/render.js',
];
const FOLDER = { path: 'C:\\Temp\\<s>\\scratchpad', files: 312, bytes: 8.5 * 1024 ** 2, lastChange: new Date(Date.now() - 7 * 86400000).toISOString(), largest: [{ name: 'wt-old/', bytes: 4.9 * 1024 ** 2 }, { name: 'prompts.js', bytes: 10240 }] };

const NOTHING = { scratchpad: null, worktrees: [], untracked: { count: 0, files: [] } };
const answerWith = fields => ({ ...NOTHING, ...fields });
const WORKTREE = { folder: 'D:\\git\\wt-<83>', branch: 'fix/route-gap', head: '1d74dee0000', changed: 0, notPushed: 0, sessions: ['s1'] };

// a page whose server gives `answer`; asked: the paths it was asked for
function newPage(answer, packages = []) {
  const asked = [];
  const readJson = async url => { if (url.endsWith('/packages')) { if (packages instanceof Error) throw packages; return packages; } asked.push(url); if (answer instanceof Error) throw answer; return answer; };
  const page = new Function('readJson', 'scheduleRender', 'state', 'sessionName', SCRIPTS.map(source).join('\n') + '\nreturn { leftBehindCardHtml, refreshLeftBehind, leftBehindView, loadAllLeftBehind, storageLeftBehindHtml, loadAllLeftPackages, storagePackagesHtml, allLeftBehindView };')(readJson, () => {}, { frozen: false, scope: 's1', sessions: new Map([['s1', { id: 's1', title: 'the <first> one' }]]) }, session => session.title);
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

test('Storage: what all sessions left', async () => {
  const scratchpads = Array.from({ length: 10 }, (_, index) => ({ session: index ? 'gone-' + index : 's1', open: !index, last: new Date(Date.now() - 3 * 86400000).toISOString(), path: 'C:\\Temp\\' + index, files: 2, bytes: 1024 ** 2 }));
  const page = newPage({ scratchpads, worktrees: [{ ...WORKTREE, changed: 2 }] });
  assert.match(page.storageLeftBehindHtml(), /Looking for/);
  await page.loadAllLeftBehind();
  const html = page.storageLeftBehindHtml();
  assert.match(html, /Left behind by agents <span class="muted">10\.0 MB/);
  assert.match(html, /the &lt;first&gt; one<\/span>\s*<span class="left-open">agent open</);
  assert.match(html, /last active 3d ago/);
  assert.match(html, /<summary>and 2 more<\/summary>/);
  assert.match(html, /2 changed files<\/span> · <span class="muted">the &lt;first&gt; one/);
  assert.doesNotMatch(html, /<button/);
  const empty = newPage({ scratchpads: [], worktrees: [] });
  await empty.loadAllLeftBehind();
  assert.match(empty.storageLeftBehindHtml(), /left no scratchpads or worktrees/);
  const failed = newPage(new Error('no <disk>'));
  await failed.loadAllLeftBehind();
  assert.match(failed.storageLeftBehindHtml(), /no &lt;disk&gt;/);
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

test('packages in Storage: the session of each, and the hidden ones behind Show all', async () => {
  const page = newPage(NOTHING, [PACKAGE, { ...PACKAGE, id: 'cargo:rg', manager: 'cargo', name: 'rg', session: 'not-loaded', confidence: 'unknown', reason: 'noManager' }, { ...PACKAGE, id: 'npm:mine', name: 'mine', confidence: 'yours' }, { ...PACKAGE, id: 'npm:kept', name: 'kept', kept: true }]);
  assert.match(page.storagePackagesHtml(), /Looking for packages/);
  await page.loadAllLeftPackages();
  const html = page.storagePackagesHtml();
  assert.match(html, /Packages left installed <span class="muted">2</);
  assert.match(html, /data-left-session="s1">the &lt;first&gt; one</);
  assert.match(html, /data-left-session="not-loaded" title="Older days[^"]*">old &lt;prompt&gt;</, 'a session that is not loaded: its link loads it');
  assert.match(html, /title="cargo was not found on this machine[^"]*">Unknown</);
  assert.match(html, /Show all: 2 more/);
  assert.doesNotMatch(html, /<b>mine|<b>kept/);
  page.allLeftBehindView.showsAll = true;
  assert.match(page.storagePackagesHtml(), /<b>mine<[^]*Probably yours[^]*<b>kept<[^]*data-kept="1">Do not keep</);
  const failed = newPage(NOTHING, new Error('no <log>'));
  await failed.loadAllLeftPackages();
  assert.match(failed.storagePackagesHtml(), /no &lt;log&gt;/);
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
