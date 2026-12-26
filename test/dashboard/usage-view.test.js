'use strict';
// The Usage view's model (server/dashboard/features/usage/model.js), run in a sandbox: its chart series and colours,
// and when it loads /api/usage.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MODEL = path.join(__dirname, '../../server/dashboard/features/usage/model.js');
const JSON_GUARDS = path.join(__dirname, '../../server/dashboard/building-blocks/json-guards.js');
const SERVER_ANSWERS = path.join(__dirname, '../../server/dashboard/building-blocks/server-answers.js');
const SEARCH = path.join(__dirname, '../../server/dashboard/features/filters/model.js');

function usageSandbox() {
  const requests = [];
  let answerFor = () => null; // query → the answer; null: the fetch waits until resolved by hand
  const pending = [];
  const context = vm.createContext({
    TEXT: { usage: { other: 'Other', unknownModel: '?' }, noProject: '-', tags: { untagged: 'no tag yet' } },
    // the tags (features/tags): shown, the 10 built-in ones
    tagsShown: () => true, sessionTags: session => session.tags || [], tagLabel: id => id, TAG_OTHER: 'other',
    shownTagIds: () => ['feature', 'bug fix', 'refactor', 'tests', 'review', 'planning', 'docs', 'ci & deploy', 'maintenance', 'research'],
    storage: { get: () => null, set() {} },
    SETTING_KEYS: {},
    TIME_LOCALE: 'en',
    twoDigits: n => String(n).padStart(2, '0'),
    state: { view: 'usage', sessions: new Map(), searchText: '', history: {}, frozen: false },
    DEFAULT_AGENT: 'claude',
    isAgentShown: () => true,
    agentKey: agent => agent || 'claude', agentName: agent => agent,
    projectKey: cwd => cwd, baseName: key => key,
    formatUsd: String, formatCompactNumber: String,
    markViewDirty() {},
    URLSearchParams, Intl, Date, Promise, Map, Set, Math, Object, Number, String, Error, clearTimeout,
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref(); return timer; }, // the midnight reload waits hours
    fetch: url => {
      const query = Object.fromEntries(new URL(url, 'http://x').searchParams);
      requests.push(query);
      const body = answerFor(query);
      const respond = answer => ({ ok: true, json: async () => answer });
      if (body) return Promise.resolve(respond(body));
      return new Promise(resolve => pending.push(() => resolve(respond({ from: query.from, to: query.to, days: [] }))));
    },
  });
  vm.runInContext(fs.readFileSync(SEARCH, 'utf8'), context, { filename: 'filters/model.js' });
  vm.runInContext(fs.readFileSync(JSON_GUARDS, 'utf8'), context, { filename: 'json-guards.js' });
  vm.runInContext(fs.readFileSync(SERVER_ANSWERS, 'utf8'), context, { filename: 'server-answers.js' });
  vm.runInContext(fs.readFileSync(MODEL, 'utf8'), context, { filename: 'usage/model.js' });
  return { context, requests, pending, setAnswer: fn => { answerFor = fn; } };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 10));

test('the project filter: only the sessions of the project count', () => {
  const { context } = usageSandbox();
  vm.runInContext("state.project = '/shop'", context);
  const shown = session => vm.runInContext('usageSessionShown', context)(session);
  assert.deepEqual([shown({ id: 'a', cwd: '/shop' }), shown({ id: 'b', cwd: '/shop/' }), shown({ id: 'c', cwd: '/blog' })], [true, true, false]);
});

test('8 models: 7 get a colour of their own and the 8th folds into Other, so no series asks for a colour that does not exist', async () => {
  const { context, setAnswer } = usageSandbox();
  context.state.sessions.set('s1', { id: 's1', agent: 'claude', cwd: '/p' });
  const today = vm.runInContext('periodDays(30)', context).at(-1);
  const models = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`model-${i}`, { usd: 10 - i, steps: 1, input: 1 }]));
  setAnswer(query => ({ from: query.from, to: query.to, days: [{ day: today, session: 's1', prompts: 1, models }] }));
  vm.runInContext("usageView.grouping = 'model'; loadUsage()", context);
  await settle();
  const summary = vm.runInContext('usageSummary()', context);
  assert.equal(summary.series.length, 8);
  assert.equal(summary.series.at(-1).key, vm.runInContext('OTHER_GROUP', context));
  assert.ok([...summary.slots.values()].every(slot => slot >= 0 && slot < 7), 'slots 0–6: --u-1 … --u-7');
});

test('a period picked while the last one loads is loaded as soon as that ends, not after the throttle', async () => {
  const { context, requests, pending } = usageSandbox();
  vm.runInContext('usageView.period = 30; loadUsage()', context);
  vm.runInContext('usageView.period = 90; showUsage()', context);
  assert.equal(requests.length, 1, 'one load at a time');
  pending.shift()();
  await settle();
  assert.equal(requests.length, 2);
  const days = vm.runInContext('periodDays(180)', context); // the period and the one before it (Topic compares them)
  assert.deepEqual([requests[1].from, requests[1].to], [days[0], days.at(-1)]);
  pending.shift()();
  await settle();
  assert.equal(requests.length, 2, 'the answer covers the period: no more loads');
});

test('while the page is frozen, session changes do not reload Usage', async () => {
  const { context, requests, setAnswer } = usageSandbox();
  setAnswer(query => ({ from: query.from, to: query.to, days: [] }));
  vm.runInContext('loadUsage()', context);
  await settle();
  vm.runInContext('state.frozen = true; usageView.lastLoadAt = 0; requestUsage()', context);
  await settle();
  assert.equal(requests.length, 1);
  assert.equal(vm.runInContext('usageView.stale', context), true, 'kept for when the page resumes');
  vm.runInContext('state.frozen = false; requestUsage()', context);
  await settle();
  assert.equal(requests.length, 2);
});

test('Topic: a session with 2 tags gives half of its prompts and cost to each; the radar compares with the period before', async () => {
  const { context, setAnswer } = usageSandbox();
  context.state.sessions.set('s1', { id: 's1', agent: 'claude', cwd: '/p', tags: ['feature', 'tests'] });
  context.state.sessions.set('s2', { id: 's2', agent: 'claude', cwd: '/p', tags: ['docs'] });
  context.state.sessions.set('s3', { id: 's3', agent: 'claude', cwd: '/p' }); // no tag yet
  const days = vm.runInContext('periodDays(14)', context); // 7 days, and the 7 before
  const usage = usd => ({ 'm': { usd, steps: 1, input: 100 } });
  setAnswer(query => ({ from: query.from, to: query.to, days: [
    { day: days.at(-1), session: 's1', prompts: 10, models: usage(4) },
    { day: days.at(-1), session: 's2', prompts: 10, models: usage(2) },
    { day: days.at(-1), session: 's3', prompts: 3, models: usage(1) },
    { day: days[0], session: 's2', prompts: 4, models: usage(1) }, // the period before: not in the totals
  ] }));
  vm.runInContext("usageView.period = 7; usageView.grouping = 'topic'; loadUsage()", context);
  await settle();
  const summary = vm.runInContext('usageSummary()', context);
  assert.equal(summary.totals.usd, 7, 'the period before is not counted');
  assert.equal(summary.totals.prompts, 23);
  const cost = Object.fromEntries(summary.series.map(series => [series.key, summary.perDay.at(-1).bySeries.get(series.key)?.usd]));
  assert.deepEqual(cost, { feature: 2, tests: 2, docs: 2, '': 1 });
  const topics = summary.topics;
  const row = id => topics.rows.find(each => each.id === id);
  assert.deepEqual([row('feature').prompts, row('tests').prompts, row('docs').prompts], [5, 5, 10]);
  assert.equal(row('docs').share, 0.5, 'shares of the tagged prompts');
  assert.equal(row('docs').change, 6);
  assert.equal(topics.untagged, 3);
  assert.equal(topics.spokes.length, 10, 'always the same spokes');
  assert.equal(topics.spokes.find(spoke => spoke.id === 'docs').before, 1);
});

test('Topic: the notice that days are not loaded covers the period before too, which the other groupings do not show', async () => {
  const { context, setAnswer } = usageSandbox();
  setAnswer(query => ({ from: query.from, to: query.to, days: [] }));
  vm.runInContext('usageView.period = 7; loadUsage()', context);
  await settle();
  const loadedFrom = vm.runInContext('periodDays(7)', context)[0]; // the server loads the last 7 days at start
  context.state.history = { loadedFrom, olderDays: 3 };
  const partialBefore = grouping => vm.runInContext(`usageView.grouping = '${grouping}'; usageSummary().partialBefore`, context);
  assert.equal(partialBefore('agent'), null);
  assert.equal(partialBefore('topic'), loadedFrom);
  context.state.history = { loadedFrom, olderDays: 0 }; // nothing older to load
  assert.equal(partialBefore('topic'), null);
});
