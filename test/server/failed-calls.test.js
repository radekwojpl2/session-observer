// How many tool calls of a session failed (failedCalls): a turn that ended with an error is one of its problems
// (failures), not a failed call.
// Run with `node --test test/server/failed-calls.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { ingestEvent, cancelScheduledReads } = require('../../server/lib/features/sessions/transcript-reader');

after(cancelScheduledReads);

let clock = Date.parse('2026-12-15T10:00:00Z');
const send = (sessionId, eventName, data = {}) =>
  ingestEvent({ ts: new Date((clock += 1000)).toISOString(), event: eventName, session_id: sessionId, agent: 'claude', data: { hook_event_name: eventName, ...data } });
const countsOf = id => { const { failures, failedCalls } = sessionSummary(sessions.get(id)); return { failures, failedCalls }; };

test('a turn that hit a rate limit has a problem and no failed call; a failed call is both', () => {
  send('F-1', 'UserPromptSubmit', { prompt: 'fix it' });
  send('F-1', 'StopFailure', { error: 'rate_limit' });
  assert.deepEqual(countsOf('F-1'), { failures: 1, failedCalls: 0 });
  send('F-1', 'PreToolUse', { tool_name: 'Read', tool_use_id: 'r1', tool_input: { file_path: 'a.js' } });
  send('F-1', 'PostToolUseFailure', { tool_name: 'Read', tool_use_id: 'r1', error: 'no such file' });
  assert.deepEqual(countsOf('F-1'), { failures: 2, failedCalls: 1 });
});
