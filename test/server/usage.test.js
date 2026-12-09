'use strict';
// Usage over time (server/lib/features/usage): each session's model steps and prompts, added up per 15 minutes as they
// arrive, then into the days of the reader's time zone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.OBSERVER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-usage-'));
const { ingest, sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { usageByDay } = require('../../server/lib/features/usage/usage-service');

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
const step = (sessionId, ts, model, tokens, extra = {}) =>
  ingest({ ts, event: 'ModelStep', session_id: sessionId, agent: 'claude', data: { model, tokens, ...extra } });
const prompt = (sessionId, ts) => ingest({ ts, event: 'UserPromptSubmit', session_id: sessionId, agent: 'claude', data: { prompt: 'go' } });

// claude-sonnet-5-5: $2 input, $10 output per million tokens
step('a', '2026-12-07T23:30:00.000Z', 'claude-sonnet-5-5', { input: 1000000, output: 0 });          // $2
step('a', '2026-12-08T09:00:00.000Z', 'claude-sonnet-5-5', { input: 0, output: 100000 });           // $1
step('a', '2026-12-08T09:05:00.000Z', 'no-such-model', { input: 500, output: 500 });                 // no price
step('b', '2026-12-08T10:00:00.000Z', 'deepseek', { input: 10, output: 10 }, { cost: 0.25 });        // reported
prompt('a', '2026-12-07T23:29:00.000Z');
prompt('a', '2026-12-08T08:59:00.000Z');

const dayOf = (answer, day, session) => answer.days.find(row => row.day === day && row.session === session);

test('the slots stay on the server: a session summary does not carry them', () => {
  assert.ok(sessions.get('a').usageSlots);
  assert.equal(sessionSummary(sessions.get('a')).usageSlots, undefined);
});

test('a step counts on the day it falls on in the time zone asked for', () => {
  const utc = usageByDay({ from: '2026-12-07', to: '2026-12-08', timeZone: 'UTC' });
  assert.equal(utc.timeZone, 'UTC');
  near(dayOf(utc, '2026-12-07', 'a').models['claude-sonnet-5-5'].usd, 2);
  near(dayOf(utc, '2026-12-08', 'a').models['claude-sonnet-5-5'].usd, 1);
  assert.equal(dayOf(utc, '2026-12-07', 'a').prompts, 1);

  // 23:30 UTC is already the next day in Warsaw (UTC+1)
  const warsaw = usageByDay({ from: '2026-12-07', to: '2026-12-08', timeZone: 'Europe/Warsaw' });
  assert.equal(dayOf(warsaw, '2026-12-07', 'a'), undefined);
  const sonnet = dayOf(warsaw, '2026-12-08', 'a').models['claude-sonnet-5-5'];
  near(sonnet.usd, 3);
  assert.equal(sonnet.steps, 2);
  assert.equal(sonnet.input, 1000000);
  assert.equal(sonnet.output, 100000);
  assert.equal(dayOf(warsaw, '2026-12-08', 'a').prompts, 2);

  // and a quarter-hour zone: 23:30 UTC is 05:15 the next day in Kathmandu (UTC+5:45)
  const kathmandu = usageByDay({ from: '2026-12-08', to: '2026-12-08', timeZone: 'Asia/Kathmandu' });
  near(dayOf(kathmandu, '2026-12-08', 'a').models['claude-sonnet-5-5'].usd, 3);
});

test('a step with no price is counted apart, and a cost the agent reports is used as it is', () => {
  const answer = usageByDay({ from: '2026-12-08', to: '2026-12-08', timeZone: 'UTC' });
  const unknown = dayOf(answer, '2026-12-08', 'a').models['no-such-model'];
  assert.equal(unknown.unpriced, 1);
  assert.equal(unknown.usd, 0);
  assert.equal(unknown.input, 500);
  near(dayOf(answer, '2026-12-08', 'b').models.deepseek.usd, 0.25);
});

test('only the days asked for come back, and days that make no sense are refused', () => {
  assert.deepEqual(usageByDay({ from: '2026-12-01', to: '2026-12-06', timeZone: 'UTC' }).days, []);
  assert.equal(usageByDay({ from: '2026-12-08', to: '2026-12-07' }), null);
  assert.equal(usageByDay({ from: 'yesterday', to: '2026-12-07' }), null);
  assert.equal(usageByDay({ from: '2024-01-01', to: '2026-12-07' }), null, 'more than a year');
  assert.equal(usageByDay({ from: '2026-12-08', to: '2026-12-08', timeZone: 'Not/AZone' }).timeZone, 'UTC');
});
