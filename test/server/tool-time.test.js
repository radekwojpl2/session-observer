// A session's time in tools (toolMs): the time a question waited for your answer is not in it.
// Run with `node --test test/server/tool-time.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { ingestEvent, cancelScheduledReads } = require('../../server/lib/features/sessions/transcript-reader');

after(cancelScheduledReads);

/** @type {(agent: string, second: number, eventName: string, data: Record<string, unknown>) => void} */
const send = (agent, second, eventName, data) =>
  ingestEvent({ ts: new Date(Date.UTC(2026, 11, 15, 10, 0, second)).toISOString(), event: eventName, session_id: 'T-' + agent, agent, data: { hook_event_name: eventName, ...data } });

for (const [agent, question] of [['claude', 'AskUserQuestion'], ['omp', 'ask']]) {
  test(`a question of ${agent} is time you took, not time in tools`, () => {
    send(agent, 0, 'UserPromptSubmit', { prompt: 'go' });
    send(agent, 1, 'PreToolUse', { tool_name: 'Read', tool_use_id: 'r', tool_input: {} });
    send(agent, 3, 'PostToolUse', { tool_name: 'Read', tool_use_id: 'r' });
    send(agent, 4, 'PreToolUse', { tool_name: question, tool_use_id: 'q', tool_input: {} });
    send(agent, 50, 'PostToolUse', { tool_name: question, tool_use_id: 'q' });
    const session = sessions.get('T-' + agent);
    assert.equal(sessionSummary(session).toolMs, 2000);
    assert.equal(session.events[session.events.length - 1].duration_ms, 46000, 'the call itself keeps how long it took');
  });
}
