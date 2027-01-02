// Copilot CLI support: its hook events become contract events (translate.js), scripts/hook.js records them and leaves out
// the hooks Copilot runs from a repository's .claude/settings.json, the installer touches only its own file, and the
// server reads model steps, texts, cost, the Context view and the limits from Copilot itself. Payloads and rows are as Copilot 1.0.129 sends them.
// Zero dependencies — run with `node --test test/agents/copilot.test.js`.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { translateHook } = require('../../server/lib/agents/copilot/translate');
const { install, remove, installed, hooksFile, installer } = require('../../server/lib/agents/copilot/setup');
const { editedFilesOf } = require('../../server/lib/agents/registry');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hook.js');
const SESSION = '0e425df0-2206-4f32-b948-2349925f248c';
const SUBAGENT = 'f36ee3e6-3432-4d28-8802-909a90128fd2';
const AT = Date.parse('2027-01-02T17:51:02.571Z');
const tempDir = name => fs.mkdtempSync(path.join(os.tmpdir(), `so-copilot-${name}-`));
const translate = (event, fields) => translateHook(event, { sessionId: SESSION, timestamp: AT, cwd: '/work/app', ...fields }, { COPILOT_HOME: '/copilot' });
const row = (type, seconds, data, agentId) => JSON.stringify({ type, data, id: `${type}-${seconds}`, timestamp: new Date(AT + seconds * 1000).toISOString(), ...(agentId ? { agentId } : {}) });
const usage = (usageId, fields) => ({ usage: { accounting: { usageId }, model: 'mai-code-2-flash', inputTokens: 14557, outputTokens: 64, cacheReadTokens: 3584, cacheWriteTokens: 0, reasoningEffort: 'medium', finishReason: 'tool_calls', maxPromptTokens: 922000, copilotUsage: { totalNanoAiu: 116514000 }, ...fields } });
const ofSubagent = { sessionId: SUBAGENT, agentId: SUBAGENT, agentType: 'explore', parentAgentId: SESSION };

// ---- translate.js

test('a session start names the session file, which its payload does not have yet', () => {
  const { event, data, native, ts } = translate('sessionStart', { source: 'new', initialPrompt: 'hi' });
  assert.equal(event, 'SessionStart');
  assert.equal(data.source, 'startup');
  assert.equal(data.session_id, SESSION);
  assert.equal(data.transcript_path, path.join('/copilot', 'session-state', SESSION, 'events.jsonl'));
  assert.equal(ts, '2027-01-02T17:51:02.571Z', 'when it happened, not when the hook ran');
  assert.equal(native.event, 'sessionStart');
  assert.equal(native.data.initialPrompt, 'hi');
});

test('a tool call, its result and its failure keep the call id', () => {
  const call = { toolCallId: 'call_1', toolName: 'powershell', toolArgs: { command: 'echo ok' } };
  const started = translate('preToolUse', call);
  assert.equal(started.event, 'PreToolUse');
  assert.deepEqual([started.data.tool_name, started.data.tool_input, started.data.tool_use_id], ['powershell', { command: 'echo ok' }, 'call_1']);
  const done = translate('postToolUse', { ...call, toolResult: { resultType: 'success', textResultForLlm: 'ok\n' } });
  assert.deepEqual([done.event, done.data.tool_response, done.data.tool_use_id], ['PostToolUse', 'ok\n', 'call_1']);
  const failed = translate('postToolUseFailure', { ...call, error: 'Path does not exist' });
  assert.deepEqual([failed.event, failed.data.error, failed.data.tool_use_id], ['PostToolUseFailure', 'Path does not exist', 'call_1']);
});

test('arguments sent as text are read: JSON, or a patch that still names its files', () => {
  assert.deepEqual(translate('preToolUse', { toolName: 'view', toolArgs: '{"path":"a.txt"}' }).data.tool_input, { path: 'a.txt' });
  const { data } = translate('preToolUse', { toolName: 'apply_patch', toolArgs: '*** Begin Patch\n*** Update File: src/a.ts\n*** End Patch' });
  assert.deepEqual(editedFilesOf(data.tool_name, data.tool_input), ['src/a.ts']);
});

test("a subagent's events go to its parent session, and its prompt and end are not the session's", () => {
  const started = translate('subagentStart', { agentId: SUBAGENT, agentType: 'explore', agentName: 'explore', parentAgentId: SESSION });
  assert.deepEqual([started.event, started.data.session_id, started.data.agent_id, started.data.agent_type], ['SubagentStart', SESSION, SUBAGENT, 'explore']);
  const call = translate('preToolUse', { ...ofSubagent, toolName: 'glob', toolArgs: {} });
  assert.deepEqual([call.event, call.data.session_id, call.data.agent_id], ['PreToolUse', SESSION, SUBAGENT]);
  for (const event of ['sessionStart', 'userPromptSubmitted', 'agentStop', 'sessionEnd']) {
    const own = translate(event, { ...ofSubagent, prompt: 'Read notes.txt' });
    assert.deepEqual([own.event, own.data.session_id, own.data.native_event], ['AgentEvent', SESSION, event]);
  }
  const ended = translate('subagentStop', { agentId: SUBAGENT, agentType: 'explore', response: 'heron' });
  assert.deepEqual([ended.event, ended.data.last_assistant_message], ['SubagentStop', 'heron']);
});

test('what has no equivalent is kept as AgentEvent, also a permission check, which comes for allowed calls too', () => {
  for (const event of ['permissionRequest', 'userPromptTransformed', 'errorOccurred', 'somethingNew']) {
    const { event: name, data, native } = translate(event, { extra: 1 });
    assert.deepEqual([name, data.native_event, native.data.extra], ['AgentEvent', event, 1]);
  }
  const asked = translate('notification', { hook_event_name: 'Notification', message: 'Allow?', notification_type: 'permission_prompt' });
  assert.deepEqual([asked.event, asked.data.notification_type], ['Notification', 'permission_prompt']);
});

test('a payload with missing or odd fields is never an error', () => {
  assert.equal(translateHook('preToolUse', {}, {}), null, 'no session: nothing to record');
  assert.equal(translate('preToolUse', {}).data.tool_name, '?');
  assert.equal(translate('agentStop', { timestamp: 'soon' }).ts, null);
  assert.equal(translate('agentStop', { timestamp: 1e300 }).ts, null);
  assert.equal(translate('subagentStop', {}).event, 'AgentEvent');
});

test('a skill, a subagent call and a tool of an MCP server get the names the dashboard knows', () => {
  const home = tempDir('mcp'), file = path.join(home, 'session-state', SESSION, 'events.jsonl');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, row('assistant.message', 1, { toolRequests: [{ toolCallId: 'call_9', name: 'my-notes-read_note', mcpServerName: 'my-notes', mcpToolName: 'read_note' }] }) + '\n');
    const nameOf = (toolName, toolCallId) => translateHook('preToolUse', { sessionId: SESSION, toolName, toolCallId, toolArgs: {} }, { COPILOT_HOME: home }).data.tool_name;
    assert.equal(nameOf('my-notes-read_note', 'call_9'), 'mcp__my-notes__read_note');
    assert.equal(nameOf('my-notes-read_note', 'call_10'), 'my-notes-read_note', 'not in the file: as Copilot names it');
    assert.equal(nameOf('skill', 'call_11'), 'Skill');
    const { data } = translate('preToolUse', { toolName: 'task', toolArgs: { agent_type: 'explore', mode: 'background', prompt: 'x' } });
    assert.deepEqual([data.tool_input.subagent_type, data.tool_input.run_in_background, data.tool_input.prompt], ['explore', true, 'x']);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("a subagent's subagent belongs to the session whose file has the subagent that started it", () => {
  const home = tempDir('nested'), folder = id => path.join(home, 'session-state', id);
  try {
    for (const [id, text] of [['other', '{}'], [SESSION, row('subagent.started', 1, { toolCallId: 'call_1' }, SUBAGENT)]]) {
      fs.mkdirSync(folder(id), { recursive: true });
      fs.writeFileSync(path.join(folder(id), 'events.jsonl'), text + '\n');
    }
    const session = fields => translateHook('subagentStart', { agentId: 'inner', ...fields }, { COPILOT_HOME: home }).data.session_id;
    assert.equal(session({ sessionId: 'nobody', parentAgentId: SUBAGENT }), SESSION);
    assert.equal(session({ sessionId: 'nobody', parentAgentId: SESSION }), SESSION);
    assert.equal(session({ sessionId: 'nobody', parentAgentId: 'unknown' }), 'unknown');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// ---- the session's name, and its limits

test('the name is read from workspace.yaml, however YAML writes it', () => {
  const { nameIn } = require('../../server/lib/agents/copilot/session-files');
  for (const [yaml, name] of [['id: 1\nname: Fix the cart\r\nbranch: x', 'Fix the cart'], ["name: 'It''s: done'", "It's: done"], ['name: "a \\"b\\""', 'a "b"'],
    ['name: |-\n  First line\n  second\nbranch: x', 'First line'], ['branch: x', ''], ['name:\nbranch: x', '']]) assert.equal(nameIn(yaml), name, yaml);
});

test('the limits are the amounts the CLI uses, and a plan without one has no such limit', () => {
  const { copilotLimits } = require('../../server/lib/agents/copilot/read-limits');
  const quota = { hasQuota: true, isUnlimitedEntitlement: false, usageAllowedWithExhaustedQuota: false, overageAllowedWithExhaustedQuota: false, resetDate: '2027-02-01T00:00:00.000Z' };
  const shown = snapshots => copilotLimits(snapshots, 'now').map(({ id, usedPercent, reached, resetsAt }) => [id, usedPercent, reached, resetsAt]);
  assert.deepEqual(shown({ chat: { ...quota, remainingPercentage: 98.9 }, completions: { ...quota, remainingPercentage: 50 }, premium_interactions: { ...quota, hasQuota: false, remainingPercentage: 0 } }),
    [['month', 1.1, false, '2027-02-01T00:00:00.000Z']]);
  assert.deepEqual(shown({ premium_interactions: { ...quota, remainingPercentage: 0 } }), [['month:premium', 100, true, '2027-02-01T00:00:00.000Z']]);
  assert.deepEqual(shown({ premium_interactions: { ...quota, remainingPercentage: 0, overageAllowedWithExhaustedQuota: true, resetDate: 'soon' } }), [['month:premium', 100, false, null]]);
  assert.deepEqual(shown({ chat: { ...quota, isUnlimitedEntitlement: true, remainingPercentage: 100 }, premium_interactions: null }), []);
});

// ---- setup.js

test('the installer writes, updates and removes only its own file', () => {
  const home = tempDir('home'), env = { COPILOT_HOME: home };
  try {
    const other = path.join(home, 'hooks', 'mine.json');
    fs.mkdirSync(path.dirname(other));
    fs.writeFileSync(other, '{"version":1,"hooks":{}}');
    assert.equal(installer.isSetUp(env), true);
    assert.equal(installed(env), null);
    assert.equal(install(env), hooksFile(env));
    assert.equal(install(env), hooksFile(env), 'again: updated');
    assert.deepEqual(installed(env), { root: ROOT });
    const { version, hooks } = JSON.parse(fs.readFileSync(hooksFile(env), 'utf8'));
    assert.equal(version, 1);
    for (const [event, [hook]] of Object.entries(hooks)) {
      assert.equal(hook.type, 'command');
      assert.equal(hook.command, `node "${HOOK}" ${event} --agent copilot; exit 0`);
    }
    assert.equal(remove(env), hooksFile(env));
    assert.equal(remove(env), null, 'there is none any more');
    assert.deepEqual(fs.readdirSync(path.dirname(other)), ['mine.json']);
    assert.equal(fs.readFileSync(other, 'utf8'), '{"version":1,"hooks":{}}');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a file of that name with a hook of yours is left as it is', () => {
  const home = tempDir('home'), env = { COPILOT_HOME: home };
  try {
    install(env);
    const config = JSON.parse(fs.readFileSync(hooksFile(env), 'utf8'));
    config.hooks.agentStop.push({ type: 'command', command: 'say done' });
    fs.writeFileSync(hooksFile(env), JSON.stringify(config));
    assert.throws(() => install(env), /not only Session Observer's/);
    assert.throws(() => remove(env), /left as it is/);
    assert.match(fs.readFileSync(hooksFile(env), 'utf8'), /say done/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('the installed command succeeds also when this copy is gone: Copilot denies a tool call when its hook fails', () => {
  const home = tempDir('home'), env = { COPILOT_HOME: home };
  try {
    install(env);
    const command = JSON.parse(fs.readFileSync(hooksFile(env), 'utf8')).hooks.preToolUse[0].command.replace('hook.js', 'gone.js');
    const [shell, ...args] = process.platform === 'win32' ? ['powershell', '-NoProfile', '-Command'] : ['sh', '-c'];
    const { status, stdout } = spawnSync(shell, [...args, command], { input: '{}', encoding: 'utf8', timeout: 30000 });
    assert.equal(status, 0);
    assert.equal(stdout, '', 'no decision');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// ---- what the session file says about your answers

const { ingestEvent, readTranscripts } = require('../../server/lib/features/sessions/transcript-reader');
const { sessions } = require('../../server/lib/features/sessions/sessions');

// a session that waits for your answer to a command, whose session file then gets `rows`
function afterAnswer(id, rows) {
  const home = tempDir('answer'), file = path.join(home, 'events.jsonl');
  const event = (name, seconds, fields) => {
    const { event: contractName, data, ts } = translateHook(name, { sessionId: id, timestamp: AT + seconds * 1000, cwd: '/work/app', ...fields }, {});
    ingestEvent({ event: contractName, ts, session_id: id, agent: 'copilot', data: { ...data, transcript_path: file } });
  };
  try {
    event('userPromptSubmitted', 0, { prompt: 'Run it' });
    event('preToolUse', 1, { toolCallId: 'call_1', toolName: 'powershell', toolArgs: { command: 'node a.js' } });
    event('notification', 2, { message: 'Run command: node a.js', notification_type: 'permission_prompt' });
    const session = sessions.get(id);
    assert.equal(session.needsYou.length, 1, 'it waits for you');
    fs.writeFileSync(file, rows.join('\n') + '\n');
    readTranscripts(session);
    return session;
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}
const answer = (kind, more) => row('permission.completed', 3, { toolCallId: 'call_1', result: { kind, ...more } });
const eventsOf = (session, name) => session.events.filter(event => event.event === name).map(event => event.data);

test('a call you refuse ends the wait and the turn: no hook says so', () => {
  const session = afterAnswer('refused', [row('abort', 2.9, { reason: 'user_initiated' }), answer('cancelled')]);
  assert.deepEqual([session.needsYou, session.busy], [[], false]);
  assert.equal(session.events.filter(event => event.event === 'Interrupt').length, 1);
});

test('a call you allow ends the wait at once, and the turn goes on', () => {
  const session = afterAnswer('allowed', [answer('approved')]);
  assert.deepEqual([session.needsYou, session.busy], [[], true]);
});

test('a refused call is denied once, with what you said, and the turn goes on', () => {
  const ended = row('tool.execution_complete', 3.1, { toolCallId: 'call_1', success: false, error: { code: 'denied', message: 'The user rejected this tool call.' } });
  const session = afterAnswer('feedback', [answer('denied-interactively-by-user', { feedback: 'Use npm' }), ended]);
  assert.deepEqual([session.needsYou, session.busy], [[], true]);
  assert.deepEqual(eventsOf(session, 'PermissionDenied').map(({ tool_name: tool, tool_input: input, reason }) => [tool, input, reason]), [['powershell', { command: 'node a.js' }, 'Use npm']]);
  assert.equal(eventsOf(afterAnswer('rule', [ended]), 'PermissionDenied').length, 1, 'a rule refused it: only its end says so');
  assert.equal(eventsOf(afterAnswer('allowed-2', [answer('approved-for-session')]), 'PermissionDenied').length, 0);
});

test('the end of a compaction, an error and another model come from the session file', () => {
  const session = afterAnswer('rows', [
    row('session.compaction_complete', 4, { success: false, error: 'no' }),
    row('session.compaction_complete', 5, { success: true, trigger: 'auto', preCompactionTokens: 900, postCompactionTokens: 100, summaryContent: 'So far' }),
    row('session.model_change', 6, { newModel: 'auto', source: 'startup' }),
    row('session.model_change', 7, { previousModel: 'gpt-6', newModel: 'claude-opus', source: 'user' }),
    row('subagent.failed', 8, { toolCallId: 'call_2', agentName: 'explore', error: 'no such model' }, SUBAGENT),
  ]);
  assert.deepEqual(eventsOf(session, 'PostCompact'), [{ trigger: 'auto', tokens_before: 900, tokens_after: 100, compact_summary: 'So far' }]);
  assert.deepEqual(eventsOf(session, 'PostModelSwitch'), [{ from_model: 'gpt-6', to_model: 'claude-opus', source: 'user' }]);
  assert.deepEqual(eventsOf(session, 'StopFailure'), [{ error: 'no such model', agent_id: SUBAGENT, agent_type: 'explore' }]);
  assert.equal(session.busy, true, "a subagent's failure does not end the turn");
  const failed = afterAnswer('failed', [row('session.error', 4, { message: 'Out of credits' })]);
  assert.deepEqual([failed.busy, eventsOf(failed, 'StopFailure')[0].error], [false, 'Out of credits']);
});

// ---- the Context view

test('the Context view shows the prompt in its parts, the conversation, and each subagent', () => {
  const { copilotSessionContext } = require('../../server/lib/agents/copilot/context');
  const home = tempDir('context'), file = path.join(home, 'events.jsonl');
  const system = 'You are Copilot.\n<custom_instruction>\nBe short.\n<imported_custom_instruction source="/work/AGENTS.md">\nUse Node.\n</imported_custom_instruction>\n</custom_instruction>\nRules.';
  const context = rows => { fs.writeFileSync(file, rows.join('\n') + '\n'); return copilotSessionContext({ id: 'c', agent: 'copilot', transcript_path: file, model: 'm', context: null }); };
  const rows = [
    row('user.message', 1, { content: 'Fix it', transformedContent: '<now>\n\nFix it', attachments: [{ type: 'file', displayName: 'a.js', path: '/work/a.js' }] }),
    row('system.message', 1.1, { content: system }),
    row('instruction.update', 1.2, { name: 'skills', content: 'Use <available_skills> here:\n<available_skills>\n<skill>\n  <name>cart</name>\n  <description>Cart rules</description>\n</skill>\n</available_skills>' }),
    row('instruction.update', 1.3, { name: 'agents', content: '- **explore**: Reads code. (Fast)\n\n- **research**: Searches.' }),
    row('instruction.update', 1.4, { name: 'deferred-tools', content: 'mcp_server_id: "notes"\ntool_name_prefix: "notes-"\ntool_ids:\n- "read"\n\nother_tool_ids:\n- "web_search"' }),
    row('session.tool_baseline', 1.5, { tools: [{ name: 'view', deferred: false }, { name: 'github-mcp-server-get_file', deferred: false }, { name: 'later', deferred: true }] }),
    row('tool_search.activated', 1.6, { toolNames: ['notes-read'] }),
    row('session.usage_record', 2, usage('s1', { inputTokens: 1040, toolTokenCount: 1000 })),
    row('assistant.message', 2.1, { apiCallId: 's1', content: 'On it', reasoningText: 'Hm', toolRequests: [{ toolCallId: 'call_1', name: 'task', arguments: { agent_type: 'explore' } }] }),
    row('subagent.started', 3, { toolCallId: 'call_1', agentName: 'explore', agentDescription: 'Look' }, SUBAGENT),
    row('user.message', 3.1, { content: 'Look at a.js' }, SUBAGENT),
    row('tool.execution_complete', 4, { toolCallId: 'call_1', success: false, error: { message: 'no' } }),
    row('session.compaction_complete', 5, { success: true, trigger: 'manual', preCompactionTokens: 9, postCompactionTokens: 4, summaryContent: 'So far' }),
    row('user.message', 6, { content: 'Undo me' }),
  ];
  try {
    const shown = context(rows);
    assert.equal(shown.system, 'You are Copilot.\nRules.');
    assert.deepEqual(shown.instructions.map(({ path: name, content }) => [name, content]), [['/work/AGENTS.md', 'Use Node.'], ['custom instructions', 'Be short.']]);
    assert.deepEqual(shown.skills, [{ name: 'cart', description: 'Cart rules' }]);
    assert.deepEqual(shown.agents.map(agent => agent.name), ['explore', 'research']);
    assert.deepEqual([shown.tools.map(tool => tool.name), shown.toolTokens], [['view', 'mcp__github-mcp-server__get_file'], 1000]);
    assert.deepEqual(shown.deferred.tools, [{ name: 'mcp__notes__read', loaded: true }, { name: 'web_search', loaded: false }]);
    assert.deepEqual(shown.items.map(item => item.kind), ['user', 'attachment', 'attachment', 'step', 'thinking', 'text', 'call', 'result', 'compact', 'summary', 'user']);
    const result = shown.items.find(item => item.kind === 'result');
    assert.deepEqual([result.error, result.text, result.agentId], [true, 'no', SUBAGENT]);
    const { type, description, toolUseId, items } = shown.subagents[SUBAGENT];
    assert.deepEqual([type, description, toolUseId, items.map(item => item.text)], ['explore', 'Look', 'call_1', ['Look at a.js']]);
    assert.ok(shown.measured.cpt > 1.5, 'measured without the tools');
    const rewound = context([...rows, row('session.snapshot_rewind', 7, { upToEventId: 'user.message-6', eventsRemoved: 1 })]);
    assert.equal(rewound.items.at(-1).kind, 'summary', 'what was rewound is gone');
    assert.equal(copilotSessionContext({ id: 'c', transcript_path: path.join(home, 'none') }).missing, true);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// ---- hook.js and the server

const DATA_DIR = tempDir('data'), COPILOT_HOME = tempDir('copilot');
let port, server;
const baseEnv = () => {
  const env = { ...process.env, COPILOT_HOME, OBSERVER_DATA_DIR: DATA_DIR, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0' };
  delete env.COPILOT_HOOK_DEPTH;
  return env;
};
const runHook = (args, payload, env = {}) => spawnSync(process.execPath, [HOOK, ...args], { input: JSON.stringify(payload), env: { ...baseEnv(), ...env }, timeout: 30000, encoding: 'utf8' });
const copilotHook = (event, seconds, fields = {}) =>
  runHook([event, '--agent', 'copilot'], { sessionId: SESSION, timestamp: AT + seconds * 1000, cwd: '/work/app', ...fields }, { COPILOT_HOOK_DEPTH: '1' });
const getJson = async apiPath => (await fetch(`http://127.0.0.1:${port}${apiPath}`)).json();

before(async () => {
  port = await freePort();
  const file = path.join(COPILOT_HOME, 'session-state', SESSION, 'events.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    row('session.usage_record', -60, usage('before')), // from before the logged part
    row('session.usage_record', 2, usage('step-1')),
    row('assistant.message', 2.1, { apiCallId: 'step-1', content: '', toolRequests: [{ toolCallId: 'call_1', name: 'view' }] }),
    row('session.usage_record', 5, usage('step-2', { inputTokens: 500, cacheReadTokens: 0, outputTokens: 10, copilotUsage: undefined }), SUBAGENT),
    'not json',
    row('session.usage_record', 7, usage('step-3', { inputTokens: 14690, cacheReadTokens: 13824, outputTokens: 5, finishReason: 'stop' })),
    row('assistant.message', 7.1, { apiCallId: 'step-3', content: 'done', toolRequests: [] }),
  ].join('\n') + '\n');
  copilotHook('sessionStart', 0, { source: 'new' });
  copilotHook('userPromptSubmitted', 1, { prompt: 'Read notes.txt' });
  copilotHook('preToolUse', 3, { toolCallId: 'call_1', toolName: 'view', toolArgs: { path: 'notes.txt' } });
  // the same event again, as Copilot runs it from .claude/settings.json
  runHook(['PreToolUse'], { hook_event_name: 'PreToolUse', session_id: SESSION, tool_use_id: 'call_1', tool_name: 'Read', tool_input: { path: 'notes.txt' } }, { COPILOT_HOOK_DEPTH: '1' });
  copilotHook('postToolUse', 4, { toolCallId: 'call_1', toolName: 'view', toolArgs: { path: 'notes.txt' }, toolResult: { resultType: 'success', textResultForLlm: 'heron' } });
  copilotHook('agentStop', 8, { stopReason: 'end_turn', stop_hook_active: false });
  // Claude Code started from a shell command of Copilot's: a session of its own, linked to it
  runHook(['UserPromptSubmit'], { hook_event_name: 'UserPromptSubmit', session_id: 'claude-1', prompt: 'hi' }, { COPILOT_CLI: '1', COPILOT_AGENT_SESSION_ID: SESSION, CLAUDE_CODE_SESSION_ID: 'claude-1' });
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: { ...baseEnv(), OBSERVER_LOAD_DAYS: '0' }, stdio: 'ignore' });
  await waitFor(async () => (await getJson('/api/health')).ok, 8000, server);
});

after(async () => {
  await stopProcess(server);
  for (const dir of [DATA_DIR, COPILOT_HOME]) fs.rmSync(dir, { recursive: true, force: true });
});

test('a Copilot session shows once, as Copilot, also when the repository has Claude Code hooks', async () => {
  const sessions = await getJson('/api/sessions');
  const session = sessions.find(each => each.id === SESSION);
  assert.equal(session.agent, 'copilot');
  assert.deepEqual([session.turns, session.toolCalls, session.tools, session.busy], [1, 1, { view: 1 }, false]);
});

test('Claude Code started by Copilot is still recorded, under its parent', async () => {
  const claude = (await getJson('/api/sessions')).find(each => each.id === 'claude-1');
  assert.equal(claude.agent, 'claude');
  assert.equal(claude.parent.id, SESSION);
});

test('the session file gives the steps, their tokens, window and cost, and what the model wrote', async () => {
  const session = (await getJson('/api/sessions')).find(each => each.id === SESSION);
  assert.equal(session.modelSteps, 3, 'the one from before the log is left out');
  assert.equal(session.model, 'mai-code-2-flash');
  assert.equal(session.effort, 'medium');
  assert.equal(session.usage.input, (14557 - 3584) + 500 + (14690 - 13824));
  assert.equal(session.usage.cache_read, 3584 + 13824);
  assert.deepEqual([session.context.tokens, session.context.window], [14690, 922000], "the main agent's last step");
  const events = await getJson(`/api/events?session=${SESSION}`);
  const steps = events.filter(event => event.event === 'ModelStep');
  assert.deepEqual([steps[0].data.tools, steps[0].data.tool_ids], [['view'], ['call_1']]);
  assert.ok(Math.abs(steps[0].data.cost - 0.00116514) < 1e-9, '0.116514 credits of $0.01');
  assert.equal('cost' in steps[1].data && steps[1].data.cost !== null && steps[1].data.cost > 0, false, 'none was given');
  assert.deepEqual([steps[1].data.subagent, steps[1].data.agent_id], [true, SUBAGENT]);
  const texts = events.filter(event => event.event === 'ModelText');
  assert.deepEqual(texts.map(event => [event.data.text, event.data.msg_id]), [['done', 'step-3']]);
});
