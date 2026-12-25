'use strict';
// The reports agents send back, as the Analyze view tracks them: a card's status after Copy, the report that opens by
// itself, and the "new" marks other tabs share. features/analyze/model.js, run with the dashboard globals it reads
// stubbed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSION = 's1';
const JSON_GUARDS = fs.readFileSync(path.join(__dirname, '../../server/dashboard/building-blocks/json-guards.js'), 'utf8');
const SERVER_ANSWERS = fs.readFileSync(path.join(__dirname, '../../server/dashboard/building-blocks/server-answers.js'), 'utf8');
const MODEL = fs.readFileSync(path.join(__dirname, '../../server/dashboard/features/analyze/model.js'), 'utf8');
const CONTROLS = fs.readFileSync(path.join(__dirname, '../../server/dashboard/features/analyze/controls.js'), 'utf8');

// the model in a page of its own; fetch answers only when the test says so
function page({ stored = {} } = {}) {
  const answers = [];
  const context = vm.createContext({
    URLSearchParams,
    location: { origin: 'http://127.0.0.1:4777', hostname: '127.0.0.1', hash: '' },
    isRemoteDashboard: () => false, // building-blocks/dom.js
    ALL_SESSIONS: 'all',
    state: { scope: SESSION, view: 'analyze', sessions: new Map([[SESSION, { id: SESSION }]]) },
    TEXT: { analyze: {} },
    SETTING_KEYS: { reportsSeen: 'so.reportsSeen' },
    storage: { get: (key, fallback) => stored[key] ?? fallback, set: (key, value) => { stored[key] = value; } },
    fetch: () => new Promise(resolve => answers.push(body => resolve({ ok: true, json: async () => body }))),
    viewNeedsDrawing: false,
  });
  vm.runInContext(JSON_GUARDS, context, { filename: 'json-guards.js' });
  vm.runInContext(SERVER_ANSWERS, context, { filename: 'server-answers.js' });
  vm.runInContext(MODEL, context, { filename: 'model.js' });
  vm.runInContext(CONTROLS, context, { filename: 'controls.js' });
  const run = code => vm.runInContext(code, context);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {
    run, stored,
    // the list fetch's answer
    answer: async list => { answers.shift()(list); await settle(); },
    // the live 'analyses' message: the session's reports now
    live: reports => run(`takeAnalyzeReports(${JSON.stringify({ id: SESSION, reports })})`),
    status: kind => run(`reportStatus(${JSON.stringify(SESSION)}, ${JSON.stringify(kind)}).status`),
    copy: kind => run(`markCopied(${JSON.stringify(SESSION)}, ${JSON.stringify(kind)})`),
    open: () => run('openReport && openReport.kind'),
    // the address changes to this #…, in the same tab
    goTo: hash => { context.location.hash = hash; run('openReportFrom(reportFromAddress())'); },
  };
}

const report = (kind, savedAt) => ({ kind, savedAt, bytes: 10 });

test('a card waits after Copy until its report comes, and a removed report does not bring the wait back', async () => {
  const p = page();
  p.run(`fetchAnalyzeReports(${JSON.stringify(SESSION)})`);
  await p.answer([]);
  assert.equal(p.status('turn-5'), 'none');
  p.copy('turn-5');
  assert.equal(p.status('turn-5'), 'waiting');
  // (a time from long ago: the server's clock, which this browser's is not compared with)
  p.live([report('turn-5', '2000-01-01T00:00:00.000Z')]);
  assert.equal(p.status('turn-5'), 'ready');
  p.live([]);
  assert.equal(p.status('turn-5'), 'none', 'removing the report that came ends the card at none, not waiting');
});

test('a card with a report already there waits for the next one', async () => {
  const p = page();
  p.run(`fetchAnalyzeReports(${JSON.stringify(SESSION)})`);
  await p.answer([report('session', '2026-12-01T10:00:00.000Z')]);
  p.copy('session');
  assert.equal(p.status('session'), 'waiting');
  p.live([report('turn-2', '2026-12-01T10:05:00.000Z'), report('session', '2026-12-01T10:00:00.000Z')]);
  assert.equal(p.status('session'), 'waiting', 'another kind came, not this one');
  p.live([report('session', '2026-12-01T09:00:00.000Z')]);
  assert.equal(p.status('session'), 'ready');
});

test('a wait ends on its own when no report comes', async () => {
  const p = page();
  p.run(`fetchAnalyzeReports(${JSON.stringify(SESSION)})`);
  await p.answer([]);
  p.copy('turn-1');
  p.run(`analyzeWaiting.get(${JSON.stringify(SESSION + ' turn-1')}).at -= ANALYZE_WAIT_MAX_MS + 1`);
  assert.equal(p.status('turn-1'), 'none');
});

test('clearing the log ends every wait', async () => {
  const p = page();
  p.run(`fetchAnalyzeReports(${JSON.stringify(SESSION)})`);
  await p.answer([]);
  p.copy('turn-1');
  p.run('forgetAnalyzeReports()');
  assert.equal(p.run('analyzeWaiting.size'), 0);
});

test('a live message before the list has come opens no report, and the older list it answered is dropped', async () => {
  const p = page();
  p.run(`fetchAnalyzeReports(${JSON.stringify(SESSION)})`);
  p.live([report('session', '2026-12-01T10:00:00.000Z')]);
  assert.equal(p.open(), null, 'a report that was already there does not open by itself');
  await p.answer([]);
  assert.deepEqual(JSON.parse(p.run('JSON.stringify(analyzeReports.list.map(listed => listed.kind))')), ['session'], 'the live list stays');
  p.live([report('turn-8', '2026-12-01T11:00:00.000Z'), report('session', '2026-12-01T10:00:00.000Z')]);
  assert.equal(p.open(), 'turn-8', 'once the list is known, a report just sent opens');
});

test('marking a report seen keeps what another tab marked', () => {
  const p = page();
  assert.equal(p.run(`isReportNew(${JSON.stringify(SESSION)}, ${JSON.stringify(report('session', 'a'))})`), true);
  // another tab opens the turn report, after this tab read the marks
  p.stored['so.reportsSeen'] = JSON.stringify({ [`${SESSION}/turn-1`]: 'b' });
  p.run(`markReportSeen(${JSON.stringify(SESSION)}, ${JSON.stringify(report('session', 'a'))})`);
  assert.deepEqual(JSON.parse(p.stored['so.reportsSeen']), { [`${SESSION}/turn-1`]: 'b', [`${SESSION}/session`]: 'a' });
});

test('a report link followed in a tab that shows the dashboard opens its report', () => {
  const p = page();
  p.goTo(`#session=${SESSION}`);
  assert.equal(p.open(), null);
  p.goTo(`#session=${SESSION}&report=turn-3`);
  assert.equal(p.open(), 'turn-3');
  assert.equal(p.run('viewNeedsDrawing'), true);
});
