'use strict';
// The Compare view's model (server/dashboard/features/compare/model.js), run in a sandbox with the dashboard scripts it
// builds on: what it measures from a session's events, and how it compares the sessions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DASHBOARD = path.join(__dirname, '../../server/dashboard');

function compareSandbox() {
  const saved = new Map();
  const context = vm.createContext({
    TEXT: { groups: {}, categories: {}, units: {} },
    storage: { get: (key, fallback) => (saved.has(key) ? saved.get(key) : fallback), set: (key, value) => saved.set(key, value) },
    SETTING_KEYS: { compare: 'so.compare' },
    location: { search: '', href: 'http://127.0.0.1:4777/' },
    history: { state: null, replaceState() {} },
    state: { sessions: new Map(), view: 'home' },
    turnBySeq: new Map([['page', 'kept']]),
    DEFAULT_AGENT: 'claude',
    FILE_TOOLS: new Set(['Read', 'Edit', 'Write', 'Grep']), COMMAND_TOOLS: new Set(['Bash']), PATCH_TOOLS: new Set(), PATH_FIELDS: ['file_path', 'path'],
    READ_TOOLS: new Set(['Read']), EDIT_TOOLS: new Set(['Edit', 'Write']), // (Grep searches: neither)
    SUBAGENT_CALL_TOOLS: new Set(), QUESTION_TOOLS: new Set(['AskUserQuestion']),
    toolGroupOfEvent: event => (event.data?.tool_name === 'Bash' ? 'shell' : event.data?.tool_name ? 'files' : null),
    isProblemEvent: event => event.event === 'PostToolUseFailure',
    formatDuration: String, formatCompactNumber: String, formatUsd: String,
    sessionCostOf: session => (session.cost?.priced ? session.cost.usd : null), isCostPartial: () => false,
    toolDisplayName: name => name, toolArgument: data => data.tool_input?.command || data.tool_input?.file_path || '',
    scheduleRender() {}, markViewDirty() {},
    agentSends: (agent, event) => !(agent === 'codex' && ['InstructionsLoaded', 'PostToolUseFailure'].includes(event)),
    sessionActivity: session => session.activity || 'ended',
    compareContextRows: () => [], // (read from the server: compare-context.test.js)
  });
  const files = ['building-blocks/format.js', 'building-blocks/tech-badges.js', 'building-blocks/patch-files.js', 'features/events/model/tool-groups.js', 'features/events/model/turns.js', 'features/compare/model.js'];
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(DASHBOARD, file), 'utf8'), context, { filename: file });
  }
  return context;
}

// a session's events, one second apart: [event, data]
const eventsOf = (sessionId, rows) => rows.map(([event, data, cost], seq) => ({
  event, data, ...(cost !== undefined && { cost_usd: cost }), seq: seq + 1, session_id: sessionId, ts: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(),
}));

test('a session is measured from its events: turns, time, files from its folder, commands, prompts', () => {
  const sandbox = compareSandbox();
  const events = eventsOf('s1', [
    ['UserPromptSubmit', { prompt: 'fix the bug' }],
    ['PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'D:\\work\\app\\src\\a.ts' } }],
    ['PreToolUse', { tool_name: 'Edit', tool_input: { file_path: 'D:\\work\\app\\src\\a.ts' } }],
    ['PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'D:\\elsewhere\\notes.md' } }],
    ['PreToolUse', { tool_name: 'Grep', tool_input: { pattern: 'x', path: 'D:\\work\\app\\lib' } }],
    ['Stop', { last_assistant_message: 'first answer' }],
    ['UserPromptSubmit', { prompt: 'run the tests' }],
    ['PreToolUse', { tool_name: 'Bash', tool_input: { command: 'cd app && cat src/b.ts | head -5; sed -n 1,20p src/c.ts 2>/dev/null' } }],
    ['Stop', { last_assistant_message: 'tests pass' }],
    ['Notification', { message: 'waiting for your input' }],
    ['SessionEnd', { reason: 'exit' }],
  ]);
  events[events.length - 1].ts = new Date(Date.UTC(2026, 0, 1, 0, 30)).toISOString(); // the window closed half an hour later
  sandbox.events = events;
  const measure = vm.runInContext(`measureSessionEvents(events, 'D:\\\\work\\\\app\\\\')`, sandbox);
  assert.deepEqual([...measure.edited], ['src/a.ts'], 'an edited path is read from the session folder, with /');
  assert.deepEqual([...measure.read], ['D:/elsewhere/notes.md', 'src/b.ts', 'src/c.ts'],
    'a file read and edited counts once, as edited; a search reads no file; cat and sed -n read theirs');
  assert.equal(measure.commands, 1);
  assert.deepEqual({ ...measure.groups }, { files: 4, shell: 1 });
  assert.equal(measure.turns.length, 2);
  assert.equal(measure.activeMs, 5000 + 2000, 'a turn ends at its reply, not when the session closes');
  assert.equal(measure.firstPrompt, 'fix the bug');
  assert.deepEqual(Array.from(measure.turns, turn => turn.answer), ['first answer', 'tests pass']);
  assert.equal(vm.runInContext(`turnBySeq.get('page')`, sandbox), 'kept', "the page's own turn index is left as it was");
});

test('each turn keeps its route in short: steps, tool calls and subagents in order, failures and subagent work marked', () => {
  const sandbox = compareSandbox();
  sandbox.events = eventsOf('s1', [
    ['UserPromptSubmit', { prompt: 'go' }],
    ['ModelStep', {}, 0.25],
    ['ModelText', { kind: 'thinking', text: 'run the tests first' }],
    ['PreToolUse', { tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'npm test' } }],
    ['PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'c1' }],
    ['SubagentStart', { agent_id: 'a1', agent_type: 'Explore' }],
    ['PreToolUse', { tool_name: 'Read', tool_use_id: 'c2', agent_id: 'a1', tool_input: { file_path: 'x.ts' } }],
    ['Stop', {}],
  ]);
  sandbox.events[4].duration_ms = 1500; // the server times a call from its PreToolUse to its result
  const turn = vm.runInContext('measureSessionEvents(events, "").turns[0]', sandbox);
  assert.equal(turn.key, 's1:1');
  assert.equal(turn.stopCount, 4);
  assert.equal(turn.cost, 0.25, "the turn costs what its model steps cost");
  assert.deepEqual(Array.from(turn.stops, stop => [stop.kind, stop.group, stop.tool || stop.text, stop.argument, stop.failed, stop.sub, stop.ms, stop.cost]), [
    ['step', 'model', '', '', false, false, null, 0.25],
    ['text', 'model', 'run the tests first', '', false, false, null, null],
    ['tool', 'shell', 'Bash', 'npm test', true, false, 1500, null],
    ['subagent', 'agents', 'Explore', '', false, false, null, null],
    ['tool', 'files', 'Read', 'x.ts', false, true, null, null],
  ]);
  assert.ok(turn.stops[1].thinking);
});

test("a command's line starts with what it does: its description, or the command after cd and the variables", () => {
  const sandbox = compareSandbox();
  const labelOf = input => {
    sandbox.events = eventsOf('s1', [['UserPromptSubmit', { prompt: 'go' }], ['PreToolUse', { tool_name: 'Bash', tool_use_id: 'c', tool_input: input }], ['Stop', {}]]);
    return vm.runInContext('measureSessionEvents(events, "").turns[0].stops[0].label', sandbox);
  };
  assert.equal(labelOf({ command: 'cd /d/app; npm test', description: 'Run the tests' }), 'Run the tests');
  assert.equal(labelOf({ command: 'cd "/d/my app" && npm test', description: '  ' }), 'npm test');
  assert.equal(labelOf({ command: `cd /d/app; S='C:/Users/me/tmp'; T="x y"\nnode run.js` }), 'node run.js');
  for (const lead of ['A=1 B=2;', 'export CI=1 &&', 'S="$TEMP/x y";', "$env:CI = '1';", '$out="$env:TEMP";', 'Set-Location D:\\app;', "Set-Location -LiteralPath 'D:\\my app';", 'cd /d D:\\app &&']) {
    assert.equal(labelOf({ command: lead + ' npm test' }), 'npm test', lead);
  }
  for (const command of ['OUT="$(npm test)"; echo 1', '$out = (npm test); echo 1', 'export PATH']) assert.equal(labelOf({ command }), command);
  assert.equal(labelOf({ command: 'cd /d/app' }), 'cd /d/app', 'nothing after it: the whole command');
  assert.equal(labelOf({ command: 'N=1 npm test' }), 'N=1 npm test', 'a variable of the command itself stays');
  assert.equal(labelOf({ command: 'OUT=$(npm test); echo $OUT' }), 'OUT=$(npm test); echo $OUT', 'a variable that runs a command stays');
});

test('a turn whose model steps are only partly priced costs at least that much', () => {
  const sandbox = compareSandbox();
  sandbox.events = eventsOf('s1', [
    ['UserPromptSubmit', { prompt: 'one' }], ['ModelStep', {}, 0.5], ['ModelStep', {}], ['Stop', {}],
    ['UserPromptSubmit', { prompt: 'two' }], ['ModelStep', {}, 0.5], ['Stop', {}],
    ['UserPromptSubmit', { prompt: 'three' }], ['ModelStep', {}], ['Stop', {}],
  ]);
  const turns = vm.runInContext('measureSessionEvents(events, "").turns', sandbox);
  assert.deepEqual(Array.from(turns, turn => [turn.cost, turn.costPartial]), [[0.5, true], [0.5, false], [null, false]]);
});

test('each value is compared with the baseline, and the best is marked where less is better', () => {
  const sandbox = compareSandbox();
  const cells = vm.runInContext(`
    const sessions = [{ toolCalls: 10, turns: 2 }, { toolCalls: 5, turns: 3 }, { toolCalls: 15, turns: 2 }];
    ({ tools: compareCells(COMPARE_METRICS.find(m => m.id === 'toolCalls'), sessions, []),
       turns: compareCells(COMPARE_METRICS.find(m => m.id === 'turns'), sessions, []),
       fromNone: compareCells(COMPARE_METRICS.find(m => m.id === 'problems'), [{ failures: 0 }, { failures: 2 }], []),
       loading: compareCells(COMPARE_METRICS.find(m => m.id === 'activeTime'), [{}, {}], [null, { activeMs: 10 }]) })`, sandbox);
  assert.deepEqual(Array.from(cells.tools, cell => [cell.value, cell.best, cell.change, cell.verdict]),
    [[10, false, null, ''], [5, true, -0.5, 'better'], [15, false, 0.5, 'worse']]);
  assert.deepEqual(Array.from(cells.turns, cell => [cell.best, cell.verdict]), [[false, ''], [false, ''], [false, '']], 'turns are neither better nor worse');
  assert.equal(cells.fromNone[1].change, Infinity);
  assert.equal(cells.fromNone[1].verdict, 'worse');
  assert.deepEqual(Array.from(cells.loading, cell => [cell.value, cell.change]), [[null, null], [10, null]], 'no change while the baseline loads');
});

test('the kind of comparison, and the files edited by more of the sessions first', () => {
  const sandbox = compareSandbox();
  const result = vm.runInContext(`
    const measure = (prompt, edited, read = []) => ({ firstPrompt: prompt, edited: new Set(edited), read: new Set(read) });
    ({ rerun: compareKind([{ agent: 'claude' }, {}], [measure('do  it', []), measure('do it', [])]),
       agents: compareKind([{ agent: 'claude' }, { agent: 'codex' }], [measure('a', []), measure('b', [])]),
       loading: compareKind([{}, {}], [measure('a', []), null]),
       files: comparedFiles([measure('', ['b.ts'], ['a.ts', 'd.ts']), measure('', ['a.ts', 'c.ts'])]) })`, sandbox);
  assert.deepEqual({ ...result.rerun }, { sameAgent: true, samePrompt: true });
  assert.deepEqual({ ...result.agents }, { sameAgent: false, samePrompt: false });
  assert.equal(result.loading.samePrompt, null);
  assert.deepEqual(Array.from(result.files, row => [row.path, [...row.by]]),
    [['a.ts', ['read', 'edited']], ['b.ts', ['edited', '']], ['c.ts', ['', 'edited']], ['d.ts', ['read', '']]], 'edited first, then by how many touched it');
});

test('the files a shell command reads: cat, head, sed -n, Get-Content; not a search, a write or a redirection', () => {
  const sandbox = compareSandbox();
  const read = command => [...vm.runInContext(`filesReadByCommand(${JSON.stringify(command)})`, sandbox)];
  assert.deepEqual(read('cat README.md docs/a.md'), ['README.md', 'docs/a.md']);
  assert.deepEqual(read("sed -n '1,120p' server/lib/x.js && head -n 40 test/y.test.js"), ['server/lib/x.js', 'test/y.test.js']);
  assert.deepEqual(read('Get-Content -Path "D:\\repo\\a.ps1" -TotalCount 50 | Select-Object -First 5'), ['D:\\repo\\a.ps1']);
  assert.deepEqual(read('rg -n pattern src/ && grep -r x lib/a.js'), [], 'a search names the files it looks in, not files it reads');
  assert.deepEqual(read("sed -i 's/a/b/' src/a.js"), [], 'sed -i changes its file');
  assert.deepEqual(read('cat src/*.js > /dev/null; npm test'), []);
  assert.deepEqual(read(['bash', '-lc', 'cat a.txt']), ['a.txt'], 'a command given as words');
});

test('up to three sessions are compared, and a session gone from the page gives its place up', () => {
  const sandbox = compareSandbox();
  const result = vm.runInContext(`
    for (const id of ['a', 'b', 'c', 'd']) state.sessions.set(id, { id });
    for (const id of ['a', 'b', 'c', 'd']) toggleCompared(id);
    const full = [...compareIds];
    makeCompareBaseline('c');
    const baselineFirst = [...compareIds];
    state.sessions.delete('a');
    toggleCompared('d');
    const afterGone = [...compareIds];
    toggleCompared('c');
    ({ full, baselineFirst, afterGone, afterRemove: [...compareIds], saved: storage.get('so.compare') })`, sandbox);
  assert.deepEqual([...result.full], ['a', 'b', 'c']);
  assert.deepEqual([...result.baselineFirst], ['c', 'a', 'b']);
  assert.deepEqual([...result.afterGone], ['c', 'b', 'd']);
  assert.deepEqual([...result.afterRemove], ['b', 'd']);
  assert.equal(result.saved, 'b,d');
});

test('clearing the comparison takes every session out at once, one not loaded yet too', () => {
  const sandbox = compareSandbox();
  const result = vm.runInContext(`
    for (const id of ['a', 'b']) state.sessions.set(id, { id });
    setCompareIds(['a', 'b', 'from-an-older-day']);
    const before = [...compareIds];
    clearCompared();
    ({ before, after: [...compareIds], saved: storage.get('so.compare') })`, sandbox);
  assert.deepEqual([...result.before], ['a', 'b', 'from-an-older-day']);
  assert.deepEqual([...result.after], []);
  assert.equal(result.saved, '', 'the browser forgets them too');
});

test('the setup of each session: its instruction files, permission modes, skills; what differs from the baseline is marked', () => {
  const sandbox = compareSandbox();
  const base = eventsOf('a', [
    ['InstructionsLoaded', { file_path: 'D:\\work\\app\\CLAUDE.md' }],
    ['UserPromptSubmit', { prompt: 'fix   the bug', permission_mode: 'default' }],
    ['UserPromptSubmit', { prompt: 'go on', permission_mode: 'acceptEdits' }],
  ]);
  const other = eventsOf('b', [
    ['InstructionsLoaded', { file_path: 'D:\\work\\app-2\\CLAUDE.md' }],
    ['InstructionsLoaded', { file_path: 'D:\\work\\app-2\\AGENTS.md' }],
    ['UserPromptSubmit', { prompt: 'fix the bug', permission_mode: 'default' }],
    ['UserPromptSubmit', { prompt: 'go on', permission_mode: 'acceptEdits' }],
  ]);
  const result = JSON.parse(vm.runInContext(`
    const sessions = [
      { id: 'a', agent: 'claude', model: 'opus', skills: { review: 1, plan: 3 }, mcp: {} },
      { id: 'b', agent: 'claude', model: 'sonnet', skills: { plan: 1, review: 2 }, mcp: { github: 4 } },
      { id: 'c', agent: 'codex', model: 'gpt', skills: {}, mcp: {} },
    ];
    const measures = [measureSessionEvents(${JSON.stringify(base)}, 'D:\\\\work\\\\app'), measureSessionEvents(${JSON.stringify(other)}, 'D:\\\\work\\\\app-2'), measureSessionEvents([], '')];
    const rows = {};
    for (const row of COMPARE_SETUP_ROWS) rows[row.id] = compareSetupCells(row, sessions, measures).map(cell => ({ names: [...cell.names], missing: cell.missing, differs: cell.differs }));
    JSON.stringify(rows)`, sandbox));
  assert.deepEqual(result.prompt.map(cell => cell.names), [['fix the bug'], ['fix the bug'], []]);
  assert.deepEqual(result.permission.map(cell => cell.names), [['default', 'acceptEdits'], ['default', 'acceptEdits'], []]);
  assert.equal(result.permission[1].differs, false);
  assert.deepEqual(result.instructions.map(cell => cell.names), [['CLAUDE.md'], ['CLAUDE.md', 'AGENTS.md'], []]);
  assert.deepEqual(result.instructions.map(cell => cell.differs), [false, true, false]);
  assert.equal(result.instructions[2].missing, true, 'an agent that never sends InstructionsLoaded has n/a, not none');
  assert.deepEqual(result.skills.map(cell => cell.names), [['plan', 'review'], ['review', 'plan'], []], 'most used first');
  assert.equal(result.skills[1].differs, false, 'the same skills in another order are the same setup');
  assert.deepEqual(result.model.map(cell => cell.differs), [false, true, true]);
  assert.deepEqual(result.mcp.map(cell => cell.differs), [false, true, false]);
});

test('how the work went: waiting on you, the times it needed you, failed calls, retries, compactions, lines changed', () => {
  const sandbox = compareSandbox();
  const events = eventsOf('s', [
    ['UserPromptSubmit', { prompt: 'go' }],                                                        // 0s
    ['PreToolUse', { tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'npm test' } }], // 1s
    ['PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'b1', error: 'exit 1' }],              // 2s
    ['PreToolUse', { tool_name: 'Bash', tool_use_id: 'b2', tool_input: { command: 'npm test' } }], // 3s: a retry
    ['PermissionRequest', { tool_name: 'Bash' }],                                                   // 4s: waits…
    ['PostToolUse', { tool_name: 'Bash', tool_use_id: 'b2' }],                                      // 5s: …1s
    ['PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'q', tool_input: {} }],             // 6s: asks…
    ['PostToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'q' }],                            // 7s: …1s
    ['PreToolUse', { tool_name: 'Edit', tool_use_id: 'e', tool_input: { file_path: 'a.js', old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc' } }],
    ['PreToolUse', { tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: 'b.js', content: 'x\ny' } }],
    ['PreCompact', { trigger: 'auto' }],
    ['PostCompact', { trigger: 'auto' }],
    ['Stop', {}],
  ]);
  const measure = JSON.parse(vm.runInContext(`JSON.stringify(measureSessionEvents(${JSON.stringify(events)}, ''))`, sandbox));
  assert.equal(measure.waitMs, 2000);
  assert.equal(measure.activeMs, 12000 - 2000, 'working time leaves the waits out');
  assert.equal(measure.interventions, 2);
  assert.deepEqual([measure.failedCalls, measure.retries, measure.compactions], [1, 1, 1]);
  assert.deepEqual([measure.linesAdded, measure.linesRemoved], [2 + 2, 1], 'only the lines that differ count');
  assert.deepEqual(measure.tools.Bash, { calls: 2, failed: 1 });
});

test("pi's and omp's edits change files and lines, though both tools are named edit and take different inputs", () => {
  const sandbox = compareSandbox();
  vm.runInContext("EDIT_TOOLS.add('edit');", sandbox);
  sandbox.events = eventsOf('s', [
    ['UserPromptSubmit', { prompt: 'go' }],
    // pi: a path and its text replacements
    ['PreToolUse', { tool_name: 'edit', tool_use_id: 'p', tool_input: { path: 'hello.py', edits: [{ oldText: "print('hi')", newText: "print('hi there')" }] } }],
    // omp 19.3: a hashline patch, whose ranges say the lines it replaces
    ['PreToolUse', { tool_name: 'edit', tool_use_id: 'o', tool_input: { input: '[data.txt#B686]\nPUT 1.=2:\n+two' } }],
    ['Stop', {}],
  ]);
  const measure = vm.runInContext("measureSessionEvents(events, '')", sandbox);
  assert.deepEqual([...measure.edited].sort(), ['data.txt', 'hello.py']);
  assert.deepEqual([measure.linesAdded, measure.linesRemoved], [1 + 1, 1 + 2]);
});

test('a number an agent cannot have is n/a, the outcome says how it ended, and rows all the same can be hidden', () => {
  const sandbox = compareSandbox();
  const result = JSON.parse(vm.runInContext(`
    TEXT.compare = { outcomes: {} };
    const sessions = [{ id: 'a', agent: 'claude', activity: 'ended' }, { id: 'b', agent: 'codex', activity: 'working' }];
    const measures = [{ failedCalls: 2, retries: 0, turns: [{ done: true, failed: false }] }, { failedCalls: 0, retries: 0, turns: [{ done: false }] }];
    const metric = id => COMPARE_METRICS.find(one => one.id === id);
    const failed = compareCells(metric('failedCalls'), sessions, measures);
    const outcome = compareCells(metric('outcome'), sessions, measures);
    JSON.stringify({ failed, outcome, sameRetries: isRowAllSame(compareCells(metric('retries'), sessions.slice(0, 1).concat(sessions.slice(0, 1)), measures)) })`, sandbox));
  assert.deepEqual(result.failed.map(cell => [cell.value, cell.na]), [[2, false], [null, true]]);
  assert.deepEqual(result.outcome.map(cell => [cell.value, cell.differs]), [['completed', false], ['running', true]]);
  assert.equal(result.sameRetries, true);
});

test('the files split into shared by all, by some, and only by one; each file keeps every session\'s edits to it', () => {
  const sandbox = compareSandbox();
  const touch = (id, calls) => eventsOf(id, [['UserPromptSubmit', { prompt: 'go' }], ...calls.map(([tool, file]) => ['PreToolUse', { tool_name: tool, tool_input: { file_path: '/r/' + file, old_string: 'a', new_string: 'b' } }])]);
  const result = JSON.parse(vm.runInContext(`
    const ms = [
      measureSessionEvents(${JSON.stringify(touch('a', [['Edit', 'x.js'], ['Edit', 'x.js'], ['Read', 'y.js'], ['Read', 'only-a.js']]))}, '/r'),
      measureSessionEvents(${JSON.stringify(touch('b', [['Edit', 'x.js'], ['Read', 'y.js']]))}, '/r'),
      measureSessionEvents(${JSON.stringify(touch('c', [['Read', 'x.js'], ['Edit', 'only-c.js']]))}, '/r'),
    ];
    JSON.stringify({
      groups: comparedFileGroups(comparedFiles(ms), 3).map(group => [group.id, group.only ?? null, group.rows.map(row => row.path)]),
      edits: ms[0].editsByFile.get('x.js').map(one => one.tool),
    })`, sandbox));
  assert.deepEqual(result.groups, [['every', null, ['x.js']], ['some', null, ['y.js']], ['only', 0, ['only-a.js']], ['only', 2, ['only-c.js']]]);
  assert.deepEqual(result.edits, ['Edit', 'Edit']);
});

test("a session that went back to its model's default level shows it as a default badge, after the level before it", () => {
  const context = vm.createContext({
    TEXT: { thinkingLevel: 'Thinking level', defaultLevel: 'default' }, escapeHtml: text => String(text), iconSvg: () => '',
    session: { effort: null, efforts: ['high', null] },
  });
  for (const file of ['features/events/model/model-settings.js', 'features/events/render/model-badges.js']) {
    vm.runInContext(fs.readFileSync(path.join(DASHBOARD, file), 'utf8'), context, { filename: file });
  }
  const { text, html } = vm.runInContext('({ text: sessionEffortText(session), html: effortBadgesHtml(sessionEfforts(session)) })', context);
  assert.equal(text, 'high → default');
  const badges = [...html.matchAll(/<span class="effb lv-(\d)" title="([^"]*)">.*?<\/svg>([^<]*)<\/span>/g)].map(match => match.slice(1));
  assert.deepEqual(badges, [['3', 'Thinking level: high', 'high'], ['0', 'Thinking level: default', 'default']]);
});

test('a compaction is measured: its time, the context before and after it, and the files read again after it', () => {
  const sandbox = compareSandbox();
  const read = file => ['PreToolUse', { tool_name: 'Read', tool_input: { file_path: file } }];
  const step = context => ['ModelStep', { tokens: { context } }];
  sandbox.events = eventsOf('s1', [
    ['UserPromptSubmit', { prompt: 'review it' }],
    read('D:/app/a.js'), ['PreToolUse', { tool_name: 'Edit', tool_input: { file_path: 'D:/app/b.js' } }], step(90000),
    ['ModelStep', { tokens: { context: 5000 }, agent_id: 'sub' }], // a subagent's context is not the session's
    ['PreCompact', { trigger: 'auto' }], ['PostCompact', { trigger: 'auto' }], step(20000),
    read('D:/app/a.js'), read('D:/app/b.js'), read('D:/app/new.js'), read('D:/app/a.js'),
    ['Stop', {}],
  ]);
  const measure = vm.runInContext("measureSessionEvents(events, 'D:/app')", sandbox);
  assert.equal(measure.compactions, 1);
  assert.equal(measure.compactingMs, 1000);
  assert.equal(measure.contextFreed, 70000);
  assert.equal(measure.readAgain, 2, 'a.js and b.js, each once; new.js was never seen before');
  const stops = measure.turns[0].stops;
  const compaction = stops.find(stop => stop.kind === 'compact').compaction;
  assert.deepEqual({ trigger: compaction.trigger, before: compaction.before, after: compaction.after, ms: compaction.ms, readAgain: [...compaction.readAgain] },
    { trigger: 'auto', before: 90000, after: 20000, ms: 1000, readAgain: ['a.js', 'b.js'] });
  assert.equal(stops.filter(stop => stop.kind === 'compact').length, 1, 'PreCompact and PostCompact are one stop');
  assert.deepEqual([...stops.filter(stop => stop.again).map(stop => stop.argument)], ['a.js', 'b.js', 'a.js']);
  assert.equal(measure.turns[0].stopCount, 9, 'a compaction is not counted as a step');
});

test('a session never compacted has nothing compacted, and an agent that sends only PostCompact still has its compaction', () => {
  const sandbox = compareSandbox();
  sandbox.events = eventsOf('s1', [['UserPromptSubmit', { prompt: 'go' }], ['ModelStep', { tokens: { context: 1000 } }], ['Stop', {}]]);
  const never = vm.runInContext('measureSessionEvents(events, "")', sandbox);
  assert.deepEqual([never.compactingMs, never.contextFreed, never.readAgain], [0, 0, 0]);
  sandbox.events = eventsOf('s2', [['UserPromptSubmit', { prompt: 'go' }], ['PostCompact', { tokens_before: 95000 }], ['ModelStep', { tokens: { context: 30000 } }], ['Stop', {}]]);
  const measure = vm.runInContext('measureSessionEvents(events, "")', sandbox);
  assert.deepEqual([measure.compactingMs, measure.contextFreed], [null, 65000], 'no PreCompact: how long it took is unknown');
});

test('a PreCompact the agent works on after (a summary started in the background) is no compaction', () => {
  const sandbox = compareSandbox();
  const read = file => ['PreToolUse', { tool_name: 'Read', tool_input: { file_path: file } }];
  const step = context => ['ModelStep', { tokens: { context } }];
  sandbox.events = eventsOf('s1', [
    ['UserPromptSubmit', { prompt: 'review it' }], read('D:/app/a.js'), step(300000),
    ['PreCompact', { trigger: 'auto' }], read('D:/app/a.js'), step(320000), ['Stop', {}],
    ['UserPromptSubmit', { prompt: '/compact' }], ['PreCompact', { trigger: 'manual' }], ['PostCompact', { trigger: 'manual' }],
    ['UserPromptSubmit', { prompt: 'go on' }], step(50000), read('D:/app/a.js'), ['Stop', {}],
  ]);
  const measure = vm.runInContext("measureSessionEvents(events, 'D:/app')", sandbox);
  assert.equal(measure.compactions, 1);
  assert.equal(measure.compactingMs, 1000);
  assert.equal(measure.contextFreed, 270000, 'from the context the compaction found, not the one the first PreCompact saw');
  assert.equal(measure.readAgain, 1, 'only the read after the compaction');
  const compactStops = measure.turns.map(turn => turn.stops.filter(stop => stop.kind === 'compact').length);
  assert.deepEqual([...compactStops], [0, 1, 0]);
  assert.equal(measure.turns[0].stops.filter(stop => stop.again).length, 0);
});

test("a compaction is the main agent’s: a subagent’s reads and compactions are left out", () => {
  const sandbox = compareSandbox();
  const read = (file, extra) => ['PreToolUse', { tool_name: 'Read', tool_input: { file_path: file }, ...extra }];
  const step = context => ['ModelStep', { tokens: { context } }];
  sandbox.events = eventsOf('s1', [
    ['UserPromptSubmit', { prompt: 'review it' }], read('D:/app/a.js'), read('D:/app/b.js', { agent_id: 'sub' }), step(90000),
    ['PreCompact', { trigger: 'auto' }], ['PostCompact', { trigger: 'auto' }],
    ['PreCompact', { agent_id: 'sub' }], // a subagent's, never closed
    step(20000), read('D:/app/a.js', { agent_id: 'sub' }), read('D:/app/b.js'), ['Stop', {}],
  ]);
  const measure = vm.runInContext("measureSessionEvents(events, 'D:/app')", sandbox);
  assert.equal(measure.compactions, 1);
  assert.equal(measure.contextFreed, 70000, "the subagent’s open PreCompact does not keep the main compaction open");
  assert.equal(measure.readAgain, 0, 'a.js was read again by a subagent, b.js had been read by one');
});

test('a file read before an earlier compaction is not read again after a later one', () => {
  const sandbox = compareSandbox();
  const read = file => ['PreToolUse', { tool_name: 'Read', tool_input: { file_path: file } }];
  sandbox.events = eventsOf('s1', [
    ['UserPromptSubmit', { prompt: 'go' }], read('D:/app/a.js'), read('D:/app/b.js'),
    ['PreCompact', {}], ['PostCompact', {}], read('D:/app/b.js'),
    ['PreCompact', {}], ['PostCompact', {}], read('D:/app/a.js'), read('D:/app/b.js'), ['Stop', {}],
  ]);
  const measure = vm.runInContext("measureSessionEvents(events, 'D:/app')", sandbox);
  const compactions = measure.turns[0].stops.filter(stop => stop.kind === 'compact').map(stop => [...stop.compaction.readAgain]);
  assert.equal(JSON.stringify(compactions), JSON.stringify([['b.js'], ['b.js']]), 'b.js, read after each; a.js not since the first');
});

test('a cost that leaves out steps without a price is never the best, and nothing above it is', () => {
  const sandbox = compareSandbox();
  sandbox.isCostPartial = session => session.cost.unpriced > 0;
  const cells = JSON.parse(vm.runInContext(`
    const cost = (usd, unpriced = 0) => ({ cost: { usd, priced: 1, unpriced } });
    const metric = COMPARE_METRICS.find(one => one.id === 'cost');
    JSON.stringify({
      partialLeast: compareCells(metric, [cost(5), cost(3), cost(0, 88)], []),
      partialMost: compareCells(metric, [cost(5), cost(3), cost(9, 2)], []),
      partialBaseline: compareCells(metric, [cost(1, 4), cost(3)], []) })`, sandbox));
  assert.deepEqual(cells.partialLeast.map(cell => [cell.value, cell.best, cell.verdict, cell.change]), [[5, false, '', null], [3, false, 'better', -0.4], [0, false, '', null]]);
  assert.deepEqual(cells.partialMost.map(cell => cell.best), [false, true, false], 'the partial one costs more already');
  assert.deepEqual(cells.partialBaseline.map(cell => [cell.best, cell.change]), [[false, null], [false, null]], 'no change from a baseline that is not all there');
});

test('sessions that did different tasks are not scored: the changes stay, without better, worse or best', () => {
  const sandbox = compareSandbox();
  const cells = vm.runInContext("compareCells(COMPARE_METRICS.find(one => one.id === 'toolCalls'), [{ toolCalls: 10 }, { toolCalls: 5 }], [], false)", sandbox);
  assert.deepEqual(Array.from(cells, cell => [cell.value, cell.best, cell.change, cell.verdict]), [[10, false, null, ''], [5, false, -0.5, '']]);
});

test('a session whose subagents still run is still running, though its own turn is done', () => {
  const sandbox = compareSandbox();
  const result = JSON.parse(vm.runInContext(`
    const running = { id: 'r', activity: 'yourTurn', subagentList: [{ ended: 'x' }, { ended: null }] };
    const parent = { id: 'p', activity: 'yourTurn', subagentList: [] }, child = { id: 'c', activity: 'working', parent: { id: 'p' } };
    for (const session of [running, parent, child]) state.sessions.set(session.id, session);
    const measure = { turns: [{ done: true }] };
    JSON.stringify({ running: compareOutcome(running, measure), parent: compareOutcome(parent, measure),
      done: compareOutcome({ id: 'd', activity: 'yourTurn', subagentList: [{ ended: 'x' }] }, measure),
      closed: compareOutcome({ ...running, activity: 'ended' }, measure) })`, sandbox));
  assert.deepEqual(result, { running: 'running', parent: 'running', done: 'completed', closed: 'completed' });
});

test('a load that fails says so and is asked for again, and the events that come clear it', async () => {
  const sandbox = compareSandbox();
  sandbox.redactValue = value => value;
  sandbox.asDashboardEvents = value => value;
  sandbox.answers = [() => { throw new Error('server down'); }, () => ({ answer: null, error: 'HTTP 500' }), () => ({ answer: [] })];
  sandbox.askServer = async () => sandbox.answers.shift()();
  const run = code => vm.runInContext(code, sandbox);
  run("const entry = {}; compareData.set('a', entry);");
  assert.equal(run("isCompareLoading([{ id: 'a' }], [null])"), true);
  for (const why of ['no answer', 'an error of the server']) {
    await run("loadCompareEvents('a', entry)");
    assert.equal(run("hasCompareLoadFailed('a')"), true, why);
    assert.equal(run("isCompareLoading([{ id: 'a' }], [null])"), false, 'failed is not loading');
    run("retryCompareLoads('a')");
    assert.deepEqual({ ...run('({ failed: entry.failed, stale: entry.stale })') }, { failed: false, stale: true }, 'the next draw asks again');
  }
  await run("loadCompareEvents('a', entry)");
  assert.equal(run("hasCompareLoadFailed('a')"), false);
  assert.ok(run('entry.measure'));
});

test('a chosen session that is not loaded keeps its place while there is room for another', () => {
  const sandbox = compareSandbox();
  const result = JSON.parse(vm.runInContext(`
    for (const id of ['a', 'b']) state.sessions.set(id, { id });
    setCompareIds(['old', 'a']);
    const missing = missingCompareIds();
    toggleCompared('b');
    const added = [...compareIds];
    toggleCompared('a');
    JSON.stringify({ missing, added, removed: compareIds })`, sandbox));
  assert.deepEqual(result, { missing: ['old'], added: ['old', 'a', 'b'], removed: ['old', 'b'] });
});

test('a turn knows how long it waited on you, and waits at the same time count once', () => {
  const sandbox = compareSandbox();
  sandbox.events = eventsOf('s', [
    ['UserPromptSubmit', { prompt: 'go' }],
    ['PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'q', tool_input: {} }],
    ['PostToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'q' }],
    ['Stop', {}],
    ['UserPromptSubmit', { prompt: 'again' }],
    ['Stop', {}],
  ]);
  const turns = vm.runInContext("measureSessionEvents(events, '').turns", sandbox);
  assert.deepEqual(Array.from(turns, turn => [turn.ms, turn.waitMs]), [[3000, 1000], [1000, 0]]);
  assert.equal(vm.runInContext('waitedWithin([{ start: 20, end: 40 }, { start: 0, end: 30 }, { start: 90, end: 200 }], 10, 100)', sandbox), 40);
});

test('a question that also asks for permission waits once, and one left open takes no time from the turns', () => {
  const sandbox = compareSandbox(), ask = { tool_name: 'AskUserQuestion', tool_use_id: 'q', tool_input: {} };
  const at = (second, event, data = {}) => ({ event, data, seq: second + 1, session_id: 's', ts: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString() });
  const measure = events => {
    sandbox.events = events;
    const { waitMs, activeMs, interventions, turns } = vm.runInContext("measureSessionEvents(events, '')", sandbox);
    assert.equal(activeMs, turns.reduce((total, turn) => total + turn.ms - turn.waitMs, 0), 'Summary and Steps say the same');
    return { waitMs, activeMs, interventions };
  };
  assert.deepEqual(measure([at(0, 'UserPromptSubmit', { prompt: 'go' }), at(40, 'PreToolUse', ask), at(40, 'PermissionRequest', ask), at(100, 'PostToolUse', ask), at(200, 'Stop')]),
    { waitMs: 60000, activeMs: 140000, interventions: 1 });
  const bash = { tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'ls' } };
  assert.deepEqual(measure([at(0, 'UserPromptSubmit', { prompt: 'go' }), at(100, 'PreToolUse', bash), at(100, 'PermissionRequest', bash), at(4100, 'UserPromptSubmit', { prompt: 'no' }), at(4200, 'Stop')]),
    { waitMs: 0, activeMs: 200000, interventions: 1 });
});

test('a wait ends when you answer, refuse or dismiss, not when Claude Code only says that it waits', () => {
  const sandbox = compareSandbox(), ask = { tool_name: 'AskUserQuestion', tool_use_id: 'q', tool_input: {} }, bash = { tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'ls' } };
  const measure = (...rows) => {
    sandbox.events = [[0, 'UserPromptSubmit', { prompt: 'go' }], ...rows].map(([second, event, data = {}], index) => ({ event, data, seq: index + 1, session_id: 's', ts: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString() }));
    const { waitMs, activeMs, turns } = vm.runInContext("measureSessionEvents(events, '')", sandbox);
    return { wait: waitMs / 1000, work: activeMs / 1000, firstTurnWait: turns[0].waitMs / 1000 };
  };
  const asked = [[10, 'PreToolUse', ask], [10, 'PermissionRequest', ask], [16, 'Notification', { notification_type: 'permission_prompt' }]];
  for (const [end, data] of [['Interrupt'], ['SessionEnd'], ['PermissionDenied', ask], ['PostToolUseFailure', ask]]) {
    assert.deepEqual(measure(...asked, [14400, end, data]), { wait: 14390, work: 10, firstTurnWait: 14390 }, end);
  }
  assert.deepEqual(measure(...asked, [500, 'UserPromptSubmit', { prompt: 'never mind' }], [530, 'Stop']), { wait: 6, work: 40, firstTurnWait: 6 }, 'the time after the last event of a turn is in no turn');
  assert.deepEqual(measure([10, 'PreToolUse', bash], [10, 'PermissionRequest', bash], [10, 'MessageDisplay'], [16, 'Notification', { notification_type: 'permission_prompt' }], [610, 'PostToolUse', bash], [620, 'Stop']),
    { wait: 600, work: 20, firstTurnWait: 600 });
});

test('two different first prompts are different tasks, also beside a session without one', () => {
  const sandbox = compareSandbox();
  const samePrompt = (...prompts) => {
    sandbox.measures = prompts.map(firstPrompt => (firstPrompt === null ? null : { firstPrompt }));
    return vm.runInContext('compareKind(measures.map(() => ({})), measures).samePrompt', sandbox);
  };
  assert.equal(samePrompt('fix', 'write docs', ''), false);
  assert.equal(samePrompt('fix', 'write docs', null), false, 'nor does one that still loads change that');
  assert.equal(samePrompt('fix', 'fix', ''), null);
  assert.equal(samePrompt('fix', 'fix'), true);
});

test('a cost of at least $2 is not the same as $2, so Only differences keeps the row', () => {
  const sandbox = compareSandbox();
  sandbox.isCostPartial = session => session.cost.unpriced > 0;
  const isSame = (...unpriced) => {
    sandbox.sessions = unpriced.map(count => ({ cost: { usd: 2, priced: 1, unpriced: count } }));
    return vm.runInContext("isRowAllSame(compareCells(COMPARE_METRICS.find(one => one.id === 'cost'), sessions, []))", sandbox);
  };
  assert.equal(isSame(3, 0), false);
  assert.equal(isSame(0, 0), true);
});

// the view's HTML too, with the English texts
function compareRenderSandbox() {
  const sandbox = compareSandbox();
  for (const file of ['building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'features/compare/render.js']) {
    vm.runInContext(fs.readFileSync(path.join(DASHBOARD, file), 'utf8'), sandbox, { filename: file });
  }
  vm.runInContext('Object.assign(TEXT, ENGLISH_TEXT)', sandbox);
  return sandbox;
}

test('a chosen session is named when no session at all is loaded, but not before the server gave any', () => {
  const sandbox = compareRenderSandbox();
  vm.runInContext("setCompareIds(['old-session']); state.history = { loadedFrom: '2026-01-02', olderDays: 3 };", sandbox);
  assert.equal(vm.runInContext('compareMissingSessionsHtml()', sandbox), '');
  const html = vm.runInContext('state.sessionsLoaded = true; compareMissingSessionsHtml()', sandbox);
  assert.match(html, /old-sess/);
  assert.match(html, /data-compare-load-older/);
});

test('the numbers stand in groups: how the run ended and what it took first, each group in one piece, titled in every language', () => {
  const sandbox = compareSandbox();
  const rows = JSON.parse(vm.runInContext('JSON.stringify(COMPARE_METRICS.map(metric => [metric.id, metric.group]))', sandbox));
  assert.deepEqual(rows.slice(0, 4).map(([id]) => id), ['outcome', 'activeTime', 'cost', 'interventions']);
  const groups = rows.map(([, group]) => group).filter((group, index, all) => group !== all[index - 1]);
  assert.equal(new Set(groups).size, groups.length, 'no group comes twice');
  const language = path.join(DASHBOARD, 'building-blocks/language');
  vm.runInContext(fs.readFileSync(path.join(language, 'i18n.js'), 'utf8'), sandbox, { filename: 'i18n.js' });
  for (const file of fs.readdirSync(path.join(language, 'translations'))) {
    vm.runInContext(fs.readFileSync(path.join(language, 'translations', file), 'utf8'), sandbox, { filename: file });
    const texts = file === 'en.js' ? 'ENGLISH_TEXT' : `TRANSLATIONS['${file.slice(0, -3)}']`;
    const titles = vm.runInContext(`Object.keys(${texts}.compare.numberGroups)`, sandbox);
    assert.deepEqual(['main', ...titles], groups, file);
  }
});

test('a group whose rows are all hidden has no title', () => {
  const sandbox = compareRenderSandbox();
  const titles = JSON.parse(vm.runInContext(`
    const session = toolCalls => ({ id: 's' + toolCalls, toolCalls, activity: 'ended' });
    const titlesShown = () => [...compareNumbersHtml([session(1), session(2)], [null, null]).matchAll(/class="cmp-group">([^<]*)</g)].map(match => match[1]);
    const all = titlesShown();
    compareDifferencesOnly = true;
    JSON.stringify({ all, different: titlesShown() })`, sandbox));
  assert.deepEqual(titles, { all: ['Time', 'Work', 'Problems', 'Context', 'Tokens', 'Files'], different: ['Work'] });
});

test("a file's row keeps its name apart from its folder, so only the folder is cut", () => {
  const sandbox = compareRenderSandbox();
  const html = vm.runInContext("comparePathHtml('server/<b>/size.js') + comparePathHtml('README.md')", sandbox);
  assert.match(html, /cmp-file-dir">server\/&lt;b&gt;\/<\/span><span class="cmp-file-name">size\.js</);
  assert.match(html, /<span class="cmp-path"><span class="cmp-file-name">README\.md</);
});
