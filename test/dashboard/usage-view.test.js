'use strict';
// The Usage view's model (server/dashboard/features/usage/model.js), run in a sandbox: its chart series and colours,
// and when it loads /api/usage.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MODEL = path.join(__dirname, '../../server/dashboard/features/usage/model.js');
const SEARCH = path.join(__dirname, '../../server/dashboard/features/filters/model.js');

function usageSandbox() {
  const requests = [];
  let answerFor = () => null; // query → the answer; null: the fetch waits until resolved by hand
  const pending = [];
  const context = vm.createContext({
    TEXT: { usage: { other: 'Other', unknownModel: '?' }, noProject: '-' },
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
  vm.runInContext(fs.readFileSync(MODEL, 'utf8'), context, { filename: 'usage/model.js' });
  return { context, requests, pending, setAnswer: fn => { answerFor = fn; } };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 10));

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
  const days = vm.runInContext('periodDays(90)', context);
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
