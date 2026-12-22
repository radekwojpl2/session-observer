// The Left behind card of a session's Overview (features/left-behind): what it shows of the scratchpad folder, when
// there is no card, and when the folder is measured again. The dashboard's scripts are plain browser scripts, so this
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

// a page whose server gives `answer`; asked: the paths it was asked for
function newPage(answer) {
  const asked = [];
  const readJson = async url => { asked.push(url); if (answer instanceof Error) throw answer; return answer; };
  const page = new Function('readJson', 'scheduleRender', 'state', SCRIPTS.map(source).join('\n') + '\nreturn { leftBehindCardHtml, refreshLeftBehind, leftBehindView };')(readJson, () => {}, { frozen: false });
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
  const html = await cardOf(FOLDER);
  assert.match(html, /Left behind/);
  assert.match(html, /312 files · 8\.5 MB · last change 7d ago/);
  assert.match(html, /C:\\Temp\\&lt;s&gt;\\scratchpad/);
  assert.match(html, /wt-old\/<\/span><span class="b">4\.9 MB/);
  assert.match(html, /prompts\.js<\/span><span class="b">10\.0 KB/);
  assert.doesNotMatch(html, /<button/);
});

test('no folder, an empty one, or an agent that reports none: no card', async () => {
  assert.equal(await cardOf({}), '');
  assert.equal(await cardOf({ ...FOLDER, files: 0, bytes: 0, largest: [] }), '');
  const page = newPage(FOLDER);
  page.refreshLeftBehind({ id: 'codex', scratchpad: null });
  assert.equal(page.leftBehindCardHtml({ id: 'codex', scratchpad: null }), '');
  assert.deepEqual(page.asked, []);
});

test('a very large folder says more than', async () => {
  assert.match(await cardOf({ ...FOLDER, files: 100000, moreFiles: true, largest: [] }), /more than 100,000 files · more than 8\.5 MB/);
});

test('a folder that cannot be measured says why', async () => {
  assert.match(await cardOf(new Error('server <error>')), /server &lt;error&gt;/);
});

test('measured once per session, not on each draw, and again after a while', async () => {
  const page = newPage(FOLDER), first = { id: 's1', scratchpad: 'x' }, second = { id: 's2', scratchpad: 'y' };
  for (let draw = 0; draw < 3; draw++) { page.refreshLeftBehind(first); await settled(); }
  assert.deepEqual(page.asked, ['/api/sessions/s1/left-behind']);
  assert.equal(page.leftBehindCardHtml(second), '', 'never the folder of another session');
  page.leftBehindView.measuredAt -= 61000;
  page.refreshLeftBehind(first); await settled();
  page.refreshLeftBehind(second); await settled();
  assert.deepEqual(page.asked.slice(1), ['/api/sessions/s1/left-behind', '/api/sessions/s2/left-behind']);
});
