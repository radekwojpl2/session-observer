// The name an agent gives a session: Claude Code writes it to its transcript (`ai-title` lines), Codex to its session
// index, OpenCode sends it as a SessionTitle event, pi (`session_info`) and omp (`title_change`) write it to their
// session file. The session's title is that name, or else the start of its first
// prompt, which the summary keeps as firstPrompt.
// Run with `node --test test/server/session-names.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { ingestEvent, readTranscripts, cancelScheduledReads } = require('../../server/lib/features/sessions/transcript-reader');
const { indexFileOf } = require('../../server/lib/agents/codex/thread-names');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-names-'));
after(() => {
  cancelScheduledReads();
  fs.rmSync(DIR, { recursive: true, force: true });
});

let clock = Date.parse('2026-12-15T10:00:00Z');
const nextTs = () => new Date((clock += 1000)).toISOString();
const send = (sessionId, agent, eventName, data = {}) =>
  ingestEvent({ ts: nextTs(), event: eventName, session_id: sessionId, agent, data: { hook_event_name: eventName, ...data } });
const appendLines = (file, rows) => fs.appendFileSync(file, rows.map(row => JSON.stringify(row) + '\n').join(''));
const summaryOf = id => sessionSummary(sessions.get(id));

test('no name from the agent: the title is the start of the first prompt', () => {
  send('N-plain', 'claude', 'SessionStart', { cwd: '/work' });
  send('N-plain', 'claude', 'UserPromptSubmit', { prompt: '  fix   the\nlogin bug  ' });
  send('N-plain', 'claude', 'UserPromptSubmit', { prompt: 'and the tests' });
  const summary = summaryOf('N-plain');
  assert.equal(summary.title, 'fix the login bug');
  assert.equal(summary.firstPrompt, 'fix the login bug');
  assert.equal(summary.lastPrompt, 'and the tests');
  assert.equal(summary.agentTitle, null);
});

test('the first line of its last reply is kept while no turn runs', () => {
  send('N-reply', 'claude', 'UserPromptSubmit', { prompt: 'fix it' });
  send('N-reply', 'claude', 'Stop', { last_assistant_message: '\n---\n## **Fixed** the `cart`\nMore.' });
  assert.equal(summaryOf('N-reply').lastReply, 'Fixed the cart');
  send('N-reply', 'claude', 'UserPromptSubmit', { prompt: 'and the tests' });
  assert.equal(summaryOf('N-reply').lastReply, null);
});

test('when it was active: a quarter of an hour without an event parts it, and a late event can join two parts', () => {
  const at = minutes => new Date(Date.parse('2026-12-15T08:00:00Z') + minutes * 60e3).toISOString();
  const sendAt = minutes => ingestEvent({ ts: at(minutes), event: 'Notification', session_id: 'N-spans', agent: 'claude', data: { hook_event_name: 'Notification' } });
  const spans = () => summaryOf('N-spans').activeSpans.map(span => span.map(ms => (ms - Date.parse(at(0))) / 60e3));
  [0, 10, 40, 45].forEach(sendAt);
  assert.deepEqual(spans(), [[0, 10], [40, 45]]);
  sendAt(25);
  assert.deepEqual(spans(), [[0, 45]]);
});

test('Claude Code: a prompt it sends itself is not the one you sent', () => {
  send('N-own', 'claude', 'UserPromptSubmit', { prompt: 'review the page' });
  for (const prompt of ['<task-notification>\n<task-id>b1</task-id>', '<agent-message from="a1">[Subagent hand-back] done</agent-message>']) {
    send('N-own', 'claude', 'UserPromptSubmit', { prompt });
    assert.equal(summaryOf('N-own').lastPrompt, 'review the page');
  }
  assert.equal(summaryOf('N-own').turns, 3, 'each one still starts a turn');
  send('N-own', 'claude', 'UserPromptSubmit', { prompt: 'what is <task-notification>?' });
  assert.equal(summaryOf('N-own').lastPrompt, 'what is <task-notification>?');
  send('N-own-first', 'claude', 'UserPromptSubmit', { prompt: '<task-notification>\n<task-id>b1</task-id>' });
  assert.equal(summaryOf('N-own-first').title, null, 'nor the name of the session');
  send('N-own-first', 'claude', 'UserPromptSubmit', { prompt: 'review the page' });
  assert.equal(summaryOf('N-own-first').title, 'review the page');
});

test("Claude Code: the transcript's last ai-title line names the session, and a new one renames it", () => {
  const transcript = path.join(DIR, 'claude.jsonl');
  appendLines(transcript, [
    { type: 'ai-title', aiTitle: 'Project docs', sessionId: 'N-claude' },
    { type: 'ai-title', aiTitle: 'Project docs with STE100 style', sessionId: 'N-claude' },
  ]);
  send('N-claude', 'claude', 'SessionStart', { cwd: '/work', transcript_path: transcript });
  send('N-claude', 'claude', 'UserPromptSubmit', { prompt: 'write the docs in STE100, short sentences please' });
  readTranscripts(sessions.get('N-claude'));
  let summary = summaryOf('N-claude');
  assert.equal(summary.title, 'Project docs with STE100 style');
  assert.equal(summary.firstPrompt, 'write the docs in STE100, short sentences please');

  appendLines(transcript, [{ type: 'ai-title', aiTitle: 'STE100 docs review', sessionId: 'N-claude' }]);
  readTranscripts(sessions.get('N-claude'));
  summary = summaryOf('N-claude');
  assert.equal(summary.title, 'STE100 docs review');
});

test("Claude Code: a subagent's transcript does not name the session", () => {
  const transcript = path.join(DIR, 'claude-sub.jsonl');
  const subagents = path.join(DIR, 'claude-sub', 'subagents');
  fs.mkdirSync(subagents, { recursive: true });
  fs.writeFileSync(transcript, '');
  appendLines(path.join(subagents, 'agent-1.jsonl'), [{ type: 'ai-title', aiTitle: 'A subagent name' }]);
  send('N-claude-sub', 'claude', 'SessionStart', { cwd: '/work', transcript_path: transcript });
  send('N-claude-sub', 'claude', 'UserPromptSubmit', { prompt: 'run the review' });
  readTranscripts(sessions.get('N-claude-sub'));
  assert.equal(summaryOf('N-claude-sub').title, 'run the review');
});

test("Codex: the session index's newest thread_name names the session", () => {
  const home = path.join(DIR, 'codex-home');
  const rollout = path.join(home, 'sessions', '2026', '12', '15', 'rollout-2026-12-15T10-00-00-N-codex.jsonl');
  const index = path.join(home, 'session_index.jsonl');
  assert.equal(indexFileOf(rollout), index);
  fs.mkdirSync(path.dirname(rollout), { recursive: true });
  fs.writeFileSync(rollout, '');
  appendLines(index, [
    { id: 'another-thread', thread_name: 'Not this one', updated_at: '2026-12-15T09:00:00Z' },
    { id: 'N-codex', thread_name: 'Guardian review', updated_at: '2026-12-15T10:00:05Z' },
  ]);
  send('N-codex', 'codex', 'SessionStart', { cwd: '/work', transcript_path: rollout });
  send('N-codex', 'codex', 'UserPromptSubmit', { prompt: 'review the guardian module' });
  readTranscripts(sessions.get('N-codex'));
  assert.equal(summaryOf('N-codex').title, 'Guardian review');
  assert.equal(summaryOf('N-codex').firstPrompt, 'review the guardian module');

  appendLines(index, [{ id: 'N-codex', thread_name: 'Guardian review, round two', updated_at: '2026-12-15T10:10:00Z' }]);
  readTranscripts(sessions.get('N-codex'));
  assert.equal(summaryOf('N-codex').title, 'Guardian review, round two');
});

test('Codex: a session the index does not name keeps its first prompt', () => {
  const rollout = path.join(DIR, 'codex-home', 'sessions', '2026', '12', '15', 'rollout-N-codex-2.jsonl');
  fs.writeFileSync(rollout, '');
  send('N-codex-2', 'codex', 'SessionStart', { cwd: '/work', transcript_path: rollout });
  send('N-codex-2', 'codex', 'UserPromptSubmit', { prompt: 'count the lines' });
  readTranscripts(sessions.get('N-codex-2'));
  assert.equal(summaryOf('N-codex-2').title, 'count the lines');
});

test('Codex: a rollout outside a sessions folder reads the index in CODEX_HOME', () => {
  const before = process.env.CODEX_HOME;
  process.env.CODEX_HOME = path.join(DIR, 'elsewhere');
  try {
    assert.equal(indexFileOf(path.join(DIR, 'rollout.jsonl')), path.join(DIR, 'elsewhere', 'session_index.jsonl'));
  } finally {
    if (before === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = before;
  }
});

test("pi: the name you give the session (/name) names it, and an empty one keeps the last", () => {
  const file = path.join(DIR, 'pi-session.jsonl');
  appendLines(file, [
    { type: 'session', version: 3, id: 'N-pi', timestamp: '2026-12-15T10:00:00.000Z', cwd: '/work' },
    { type: 'message', id: 'a1', parentId: null, timestamp: '2026-12-15T10:00:01.000Z', message: { role: 'user', content: 'count the lines' } },
    { type: 'session_info', id: 'a2', parentId: 'a1', timestamp: '2026-12-15T10:00:05.000Z', name: 'Line count' },
  ]);
  send('N-pi', 'pi', 'SessionStart', { cwd: '/work', transcript_path: file });
  send('N-pi', 'pi', 'UserPromptSubmit', { prompt: 'count the lines' });
  readTranscripts(sessions.get('N-pi'));
  assert.equal(summaryOf('N-pi').title, 'Line count');
  appendLines(file, [{ type: 'session_info', id: 'a3', parentId: 'a2', timestamp: '2026-12-15T10:01:00.000Z', name: '' }]);
  readTranscripts(sessions.get('N-pi'));
  assert.equal(summaryOf('N-pi').title, 'Line count');
});

test("omp: each title_change row names the session, without omp's icon", () => {
  const file = path.join(DIR, 'omp-session.jsonl');
  // (the first line is omp's fixed-width slot, which it rewrites in place: the rows after it say the same)
  appendLines(file, [
    { type: 'title', v: 1, title: '', updatedAt: '2026-12-15T10:00:00.000Z', pad: ' '.repeat(40) },
    { type: 'session', version: 3, id: 'N-omp', timestamp: '2026-12-15T10:00:00.000Z', cwd: '/work' },
  ]);
  send('N-omp', 'omp', 'SessionStart', { cwd: '/work', transcript_path: file });
  send('N-omp', 'omp', 'UserPromptSubmit', { prompt: 'read this issue https://github.com/radekwojpl2/session-observer/issues/214' });
  readTranscripts(sessions.get('N-omp'));
  assert.equal(summaryOf('N-omp').title, 'read this issue https://github.com/radekwojpl2/session-observer/issues/214');
  appendLines(file, [{ type: 'title_change', id: 'b1', parentId: null, timestamp: '2026-12-15T10:00:18.000Z', title: '\u{F0DC8} ISSUE: Read session-observer issue 214', source: 'auto' }]);
  readTranscripts(sessions.get('N-omp'));
  assert.equal(summaryOf('N-omp').title, 'ISSUE: Read session-observer issue 214');
  appendLines(file, [{ type: 'title_change', id: 'b2', parentId: 'b1', timestamp: '2026-12-15T10:05:00.000Z', title: 'Issue 214 review', source: 'user' }]);
  readTranscripts(sessions.get('N-omp'));
  assert.equal(summaryOf('N-omp').title, 'Issue 214 review');
});

test('OpenCode: a SessionTitle event names the session, and a later one renames it', () => {
  send('N-opencode', 'opencode', 'SessionStart', { cwd: '/work', title: 'New session - 2026-12-15T10:00:00.000Z' });
  send('N-opencode', 'opencode', 'UserPromptSubmit', { prompt: 'the login redirects to the wrong page' });
  assert.equal(summaryOf('N-opencode').title, 'the login redirects to the wrong page');
  send('N-opencode', 'opencode', 'SessionTitle', { title: 'Fix login redirect' });
  assert.equal(summaryOf('N-opencode').title, 'Fix login redirect');
  send('N-opencode', 'opencode', 'SessionTitle', { title: 'Fix login redirect loop' });
  assert.equal(summaryOf('N-opencode').title, 'Fix login redirect loop');
  assert.equal(summaryOf('N-opencode').firstPrompt, 'the login redirects to the wrong page');
});
