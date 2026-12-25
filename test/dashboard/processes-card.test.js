// The Processes card of a session's Overview (features/processes): the programs, what it says when there are none, and
// when it asks for them. The dashboard's scripts are plain browser scripts, so this evaluates the ones the card reads
// in the page's order.
// Run with `node --test test/dashboard/processes-card.test.js`.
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
  'features/overview/render/page.js', 'features/overview/render/lists.js', 'features/processes/model.js', 'features/processes/render.js',
];
const program = (pid, name, fields = {}) => ({ pid, depth: 0, isAgent: false, name, args: '', cpu: 0, memory: 1024 ** 2, started: new Date(Date.now() - 120000).toISOString(), ...fields });
const RUNNING = { state: 'running', count: 2, programs: [program(10, 'claude', { isAgent: true, cpu: 4 }), program(11, 'node', { depth: 1, args: 'vite <x>', cpu: 163 })] };
const SESSION = { id: 's1' };

function newPage(answer, page = {}) {
  const asked = [], doc = { hidden: false, ...page };
  const answerTo = async url => { asked.push(url); if (answer instanceof Error) throw answer; return answer; };
  const made = vm.compileFunction(SCRIPTS.map(source).join('\n') + '\nreturn { leftRunningBadgeHtml, processesCardHtml, refreshProcesses, setProcessesShut, processesView };', ['fetch', 'state', 'document'])(async url => { const body = await answerTo(url); return { ok: true, status: 200, json: async () => body }; }, { frozen: false }, doc);
  const refresh = async () => { made.refreshProcesses(SESSION, () => {}); await new Promise(resolve => setImmediate(resolve)); };
  return { ...made, asked, refresh, card: () => made.processesCardHtml(SESSION) };
}
async function cardOf(answer) {
  const page = newPage(answer);
  await page.refresh();
  return page.card();
}

test('the agent and its programs, with CPU, memory and start', async () => {
  const html = await cardOf(RUNNING);
  assert.match(html, /2 running · CPU 167% · 2\.0 MB/);
  assert.match(html, /<b>claude<\/b> <span class="proc-agent">agent<\/span>/);
  assert.match(html, /--depth:1[^]*<b>node<\/b> <span class="mono">vite &lt;x&gt;<\/span>[^]*<td>11<\/td><td>163%/);
  assert.match(html, /2m ago/);
  assert.doesNotMatch(html, /proc-left/);
});

test('programs left running after the agent stopped', async () => {
  const html = await cardOf({ state: 'stopped', count: 1, programs: [program(12, 'cmd'), program(13, 'node', { depth: 1 })] });
  assert.match(html, /1 left running/);
  assert.match(html, /proc-left/);
});

test('the badge of a session that left programs running', () => {
  const { leftRunningBadgeHtml } = newPage(RUNNING);
  assert.equal(leftRunningBadgeHtml({ leftRunning: 0 }), '');
  assert.match(leftRunningBadgeHtml({ leftRunning: 2 }), />⚠ 2 left running</);
  assert.match(leftRunningBadgeHtml({ leftRunning: 2 }, true), /aria-label="2 left running">⚠ 2</);
});

test('nothing to show says why', async () => {
  for (const [state, says] of [['stopped', /Nothing is left running/], ['unknown', /process is not known/], ['unsupported', /Not available on this system/]]) {
    assert.match(await cardOf({ state, count: 0, programs: [] }), says);
  }
  assert.match(await cardOf(new Error('no <ps>')), /no &lt;ps&gt;/);
  assert.match(newPage(RUNNING).card(), /Reading the programs/);
});

test('asked for only while the card is open and the page shows, and not on each draw', async () => {
  const hidden = newPage(RUNNING, { hidden: true });
  await hidden.refresh();
  assert.deepEqual(hidden.asked, []);
  const page = newPage(RUNNING);
  await page.refresh(); await page.refresh();
  assert.deepEqual(page.asked, ['/api/sessions/s1/processes']);
  page.processesView.readAt -= 5001;
  await page.refresh();
  assert.equal(page.asked.length, 2);
  page.setProcessesShut(true);
  page.processesView.readAt = 0;
  await page.refresh();
  assert.equal(page.asked.length, 2);
  assert.match(page.card(), /aria-expanded="false"/);
  assert.doesNotMatch(page.card(), /<table/);
});
