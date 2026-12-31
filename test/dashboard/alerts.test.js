// Alerts (server/dashboard/features/alerts/model.js): which sessions newly need you, newly finished a turn, or newly
// filled their context past a threshold.
// Runs session-activity.js and the alerts model in a vm. Zero dependencies — run with `node --test test/dashboard/alerts.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DASHBOARD = path.join(__dirname, '..', '..', 'server', 'dashboard');
const FILES = ['features/events/model/session-activity.js', 'features/alerts/model.js', 'features/alerts/limit-alerts.js'].map(file => path.join(DASHBOARD, file));

function loadContext(mode) {
  const context = vm.createContext({
    LIMIT_ALMOST_OUT: 90, // features/limits/model.js
    storage: { get: () => mode, set: () => {} },
    SETTING_KEYS: { alerts: 'so.notify' },
    state: { frozenAt: null, frozenSessions: null },
  });
  for (const file of FILES) vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  return context;
}
function loadAlerts(mode) {
  const context = loadContext(mode);
  return (sessions, now) => Array.from(vm.runInContext('newAlerts', context)(sessions, now), alert => `${alert.session.id}:${alert.kind}`);
}

const now = () => new Date().toISOString();
const session = (id, fields = {}) => ({ id, last: now(), ended: null, busy: false, needsYou: [], ...fields });
const permission = since => ({ kind: 'permission', tool: 'Bash', since });

test('the first look only records: waits already open do not alert', () => {
  const alerts = loadAlerts('needsYou');
  assert.deepEqual(alerts([session('a', { needsYou: [permission('t1')] })]), []);
  assert.deepEqual(alerts([session('a', { needsYou: [permission('t1')] })]), []);
});

test('a new wait alerts once', () => {
  const alerts = loadAlerts('needsYou');
  alerts([session('a', { busy: true })]);
  assert.deepEqual(alerts([session('a', { busy: true, needsYou: [permission('t1')] })]), ['a:needsYou']);
  assert.deepEqual(alerts([session('a', { busy: true, needsYou: [permission('t1')] })]), []);
  // answered, then a second permission later
  alerts([session('a', { busy: true })]);
  assert.deepEqual(alerts([session('a', { busy: true, needsYou: [permission('t2')] })]), ['a:needsYou']);
});

test('a finished turn alerts only in "also when done" mode', () => {
  for (const [mode, expected] of [['needsYou', []], ['alsoDone', ['a:done']]]) {
    const alerts = loadAlerts(mode);
    alerts([session('a', { busy: true })]);
    assert.deepEqual(alerts([session('a')]), expected, mode);
  }
});

test('a turn that ends right after a wait still counts as done', () => {
  const alerts = loadAlerts('alsoDone');
  alerts([session('a', { busy: true })]);
  assert.deepEqual(alerts([session('a', { busy: true, needsYou: [permission('t1')] })]), ['a:needsYou']);
  assert.deepEqual(alerts([session('a')]), ['a:done']);
});

test('stale and ended sessions do not alert', () => {
  const alerts = loadAlerts('alsoDone');
  const old = new Date(Date.now() - 60 * 60000).toISOString();
  alerts([session('a', { busy: true }), session('b', { busy: true })]);
  assert.deepEqual(alerts([
    session('a', { last: old, needsYou: [permission('t1')] }),
    session('b', { ended: now() }),
  ]), []);
});

const crossing = (threshold, ts) => ({ threshold, ts, seq: 1, tokens: 1, window: 2, pct: 0.5 });
const atOne = Date.parse('2026-01-01T01:00:00Z');

test('a context crossing alerts once, in both modes, and not at the first look', () => {
  for (const mode of ['needsYou', 'alsoDone']) {
    const alerts = loadAlerts(mode);
    assert.deepEqual(alerts([session('a', { contextCrossings: [crossing(0.5, '2026-01-01T00:59:00Z')] })], atOne), [], mode);
    const crossed = session('a', { contextCrossings: [crossing(0.5, '2026-01-01T00:59:00Z'), crossing(0.75, '2026-01-01T00:59:30Z')] });
    assert.deepEqual(alerts([crossed], atOne), ['a:context'], mode);
    assert.deepEqual(alerts([crossed], atOne), [], mode);
  }
  assert.deepEqual(loadAlerts('off')([session('a')], atOne), []);
});

test('an old context crossing (from a load of older days) does not alert', () => {
  const alerts = loadAlerts('needsYou');
  alerts([], atOne);
  assert.deepEqual(alerts([session('old', { contextCrossings: [crossing(0.9, '2026-01-01T00:10:00Z')] })], atOne), []);
});

// ---- usage limits
const HOUR = 3600000;
const limitAt = (usedPercent, more = {}) => ({ agent: 'claude', provider: 'anthropic', id: '5h', usedPercent, reached: false,
  resetsAt: new Date(atOne + 2 * HOUR).toISOString(), readAt: new Date(atOne).toISOString(), ...more });
function loadLimitAlerts() {
  const newLimitAlerts = vm.runInContext('newLimitAlerts', loadContext('needsYou'));
  return (limits, now = atOne) => Array.from(newLimitAlerts(limits, now), ({ limit, kind }) => `${limit.id}:${kind}:${limit.usedPercent}`);
}

test('a limit that passes 90% alerts once, and once more when it is reached', () => {
  const alerts = loadLimitAlerts();
  assert.deepEqual(alerts([limitAt(88)]), []);
  assert.deepEqual(alerts([limitAt(91)]), ['5h:almostOut:91']);
  assert.deepEqual(alerts([limitAt(93)]), []);
  assert.deepEqual(alerts([limitAt(89), limitAt(12, { id: '7d' })]), []);
  assert.deepEqual(alerts([limitAt(94, { resetsAt: new Date(atOne + 2 * HOUR + 1000).toISOString() })]), [], 'the same window, a second off');
  assert.deepEqual(alerts([limitAt(100, { reached: true })]), ['5h:reached:100']);
  assert.deepEqual(alerts([limitAt(100, { reached: true })]), []);
});

test('a limit reached at once gives one alert, not two', () => {
  const alerts = loadLimitAlerts();
  alerts([limitAt(40)]);
  assert.deepEqual(alerts([limitAt(null, { reached: true })]), ['5h:reached:null']);
  assert.deepEqual(alerts([limitAt(95)]), []);
});

test('the next window can alert again, and a limit past its reset time does not', () => {
  const alerts = loadLimitAlerts();
  alerts([limitAt(10)]);
  assert.deepEqual(alerts([limitAt(91)]), ['5h:almostOut:91']);
  const later = atOne + 3 * HOUR, next = { resetsAt: new Date(later + 4 * HOUR).toISOString(), readAt: new Date(later).toISOString() };
  assert.deepEqual(alerts([limitAt(91)], later), []);
  assert.deepEqual(alerts([limitAt(92, next)], later), ['5h:almostOut:92']);
});

test('no alert for a limit that passed 90% before the page opened, nor for an old reading that comes later', () => {
  const alerts = loadLimitAlerts();
  assert.deepEqual(alerts([limitAt(95)]), []);
  assert.deepEqual(alerts([limitAt(96)]), []);
  const old = { id: '7d', readAt: new Date(atOne - 2 * HOUR).toISOString() };
  assert.deepEqual(alerts([limitAt(96), limitAt(95, old)]), []);
});
