// The Limits view (features/limits): a card for each agent, a bar for each limit, and what it says when a value is not
// known, reached, or from before a reset. Run with `node --test test/dashboard/limits-view.test.js`.
'use strict';
const vm = require('vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/json-guards.js', 'building-blocks/format.js', 'building-blocks/server-answers.js',
  'features/overview/render/lists.js', 'features/limits/model.js', 'features/limits/render.js',
];
const AGENTS = new Map([['claude', 'statusLine'], ['codex', 'plan'], ['opencode', 'reachedOnly'], ['pi', 'headers']].map(([id, limitsNoteKey]) => [id, { id, name: { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', pi: 'pi' }[id], limitsNoteKey }]));
const HOUR = 3600000, at = ms => new Date(Date.now() + ms).toISOString();
const limit = (agent, id, usedPercent, more = {}) => ({ agent, provider: agent === 'codex' ? 'openai' : 'anthropic', id, windowMinutes: null, usedPercent, resetsAt: at(2 * HOUR + 10.5 * 60000), reached: false, source: 'statusLine', readAt: at(-5 * 60000), ...more });

// a page whose server gives these limits and agents, with sessions of these agents
function newPage(limits, agents = [], sessionsOf = []) {
  const answers = { '/api/limits': limits, '/api/limits/agents': agents, '/api/limits/read-now': { limits, failure: { kind: 'notLoggedIn', message: '' } } };
  const page = vm.compileFunction(SCRIPTS.map(source).join('\n') + '\nreturn { loadLimits, takeLimits, limitsViewHtml, readLimitsNow };', ['fetch', 'markViewDirty', 'state', 'AGENTS', 'agentKey', 'agentName', 'checkLimitAlerts', 'location'])(
    async url => { if (answers[url] instanceof Error) throw answers[url]; return { ok: true, status: 200, json: async () => answers[url] }; }, () => {},
    { sessions: new Map(sessionsOf.map((agent, i) => [String(i), { agent }])) }, AGENTS, agent => agent || 'claude', agent => AGENTS.get(agent)?.name || agent, () => {}, { hostname: '127.0.0.1' });
  return page;
}
const cardsOf = html => Object.fromEntries([...html.matchAll(/<section class="ucard vtile lim-card" data-item="(\w+)">([^]*?)<\/section>/g)].map(([, agent, card]) => [agent, card]));
async function cards(...args) {
  const page = newPage(...args);
  await page.loadLimits();
  return cardsOf(page.limitsViewHtml());
}

test('each agent has its bars, with the used part, the reset time and the age of the value', async () => {
  const shown = await cards([limit('codex', '7d', 30, { source: 'rollout' }), limit('claude', '7d', 41.25), limit('claude', '5h', 55)]);
  assert.deepEqual(Object.keys(shown), ['claude', 'codex']);
  assert.match(shown.claude, /Anthropic[^]*<b>5 hours<\/b><span class="lim-used">55% used[^]*aria-valuenow="55"><i style="width:55%">[^]*resets in 2h 10m[^]*read 5m ago from the status line[^]*<b>Week<\/b><span class="lim-used">41\.3% used/);
  assert.match(shown.codex, /OpenAI[^]*<b>Week<\/b><span class="lim-used">30% used[^]*from the session file/);
});

test('an agent that reports nothing shows n/a and the reason, never 0%', async () => {
  const shown = await cards([limit('claude', '5h', 55)], [{ agent: 'claude', setup: null }, { agent: 'pi', setup: null }], ['opencode']);
  assert.match(shown.pi, /<b>n\/a<\/b> Only some providers send their limits/);
  assert.match(shown.opencode, /<b>n\/a<\/b> OpenCode reports a limit only when it is reached/, 'an agent with a session has a card too');
  assert.doesNotMatch(shown.pi + shown.opencode, /0%/);
  assert.equal(shown.codex, undefined, 'an agent that is not here has none');
});

test('after the reset time the old value is not shown as the current one', async () => {
  const past = { resetsAt: at(-HOUR) };
  for (const usedPercent of [90, null]) { // as the server sends it before and after it looked at the time
    const { claude } = await cards([limit('claude', '5h', usedPercent, past)]);
    assert.match(claude, /Not current[^]*n\/a[^]*was reset[^]*A new value comes when the agent works again/);
    assert.doesNotMatch(claude, /90|progressbar|lim out/);
  }
});

test('a reached limit says so, with and without a percentage; one nearly full has the number too', async () => {
  const { claude } = await cards([limit('claude', '5h', null, { reached: true }), limit('claude', '7d', 80), limit('claude', 'spend', 104, { reached: true })]);
  assert.match(claude, /class="lim out"[^>]*>\s*<div class="lim-top"><b>5 hours<\/b><span class="lim-state">Reached<\/span><span class="lim-used">n\/a/);
  assert.match(claude, /class="lim near"[^>]*>[^]*80% used/);
  assert.match(claude, /Spend limit[^]*104% used[^]*aria-valuenow="100"><i style="width:100%">/);
});

test('a new value shows with no reload', async () => {
  const page = newPage([limit('claude', '5h', 55)]);
  await page.loadLimits();
  page.takeLimits({ limits: [limit('claude', '5h', 61)] });
  assert.match(page.limitsViewHtml(), /61% used/);
});

test('with no limit at all it says when each agent reports one, and how to set Claude Code up', async () => {
  const page = newPage([], [{ agent: 'claude', setup: 'npx <statusline>' }, { agent: 'codex', setup: null }]);
  assert.match(page.limitsViewHtml(), /Loading the limits/);
  await page.loadLimits();
  const html = page.limitsViewHtml(), shown = cardsOf(html);
  assert.match(html, /No agent has reported a limit yet/);
  assert.match(shown.claude, /claude\.ai subscription[^]*run this in a terminal: <code class="mono">npx &lt;statusline&gt;</);
  assert.match(shown.codex, /ChatGPT plan/);
  assert.doesNotMatch(shown.codex, /lim-setup/);
});

test('a limit of its own name keeps it, and an error is shown', async () => {
  const { codex } = await cards([limit('codex', '5h:<Spark>', 5), limit('codex', 'primary', 6)]);
  assert.match(codex, /5 hours · &lt;Spark&gt;[^]*<b>primary</);
  const page = newPage(new Error('no <server>'));
  await page.loadLimits();
  assert.match(page.limitsViewHtml(), /Could not load the limits: no &lt;server&gt;/);
});

test('Read now is a button only where it is on; when it fails the card says why and keeps its values', async () => {
  const readNow = on => ({ on, keyVariable: '', kind: 'program', target: 'codex app-server', keyVariableExample: '' });
  const agents = [{ agent: 'claude', setup: null, readNow: null }, { agent: 'codex', setup: null, readNow: readNow(true) }];
  const page = newPage([limit('codex', '5h', 42)], agents);
  await page.loadLimits();
  const before = cardsOf(page.limitsViewHtml());
  assert.match(before.codex, /<button[^>]*data-limits-read="codex" title="Starts codex app-server\.[^>]*>Read now</);
  assert.doesNotMatch(before.claude, /<button/);
  const reading = page.readLimitsNow('codex');
  assert.match(cardsOf(page.limitsViewHtml()).codex, / disabled>Reading…</);
  await reading;
  assert.match(cardsOf(page.limitsViewHtml()).codex, />Read now<[^]*This agent is not logged in[^]*42% used/);
  assert.doesNotMatch((await cards([], [{ agent: 'codex', setup: null, readNow: readNow(false) }])).codex, /<button/);
});
