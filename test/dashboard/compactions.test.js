'use strict';
// Compactions in the dashboard's views: a /compact after the last turn shows before the next prompt, and the Context
// view draws a compaction between turns outside the turn boxes, with the summary beside it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DASHBOARD = path.join(__dirname, '../../server/dashboard');
const TEXT = {
  sessionStart: 'Session start', betweenTurns: 'Between turns', compacted: 'Compacted', atTokens: x => `at ${x} tokens`,
  replacedBelow: 'below was replaced', replacedAbove: 'above was replaced', compactionSummary: 'Compaction summary',
  turnN: n => `Turn ${n}`, afterCompaction: 'After compaction', beforeFirstPrompt: 'Before the first prompt',
  expandTurn: 'expand', collapseTurn: 'collapse', showTurnInDetails: '', inDetails: '', detailsGo: '', claude: 'Claude',
  groups: { you: 'You' }, outX: String,
};

function load(context, files) {
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(DASHBOARD, file), 'utf8'), context, { filename: file });
  return context;
}

// ---- turns
function turnsOf(events) {
  const context = load(vm.createContext({
    TEXT, turnBySeq: new Map(), toolGroupOfEvent: () => 'other', isProblemEvent: () => false, eventTime: event => Date.parse(event.ts),
  }), ['features/events/model/turns.js']);
  context.events = events.map(([event, data = {}], seq) => ({ event, data, seq, session_id: 's', ts: new Date(seq * 1000).toISOString() }));
  return vm.runInContext('buildTurns(events).map(turn => ({ prompt: turn.prompt, compactions: turn.compactions, '
    + 'between: isBetweenTurns(turn), title: turn.prompt ?? preludeTitle(turn), events: turn.events.map(event => event.event) }))', context);
}

const FIRST_TURN = [['SessionStart'], ['UserPromptSubmit', { prompt: 'first' }], ['ModelStep'], ['Stop']];

test('a /compact after the last turn is a turn of its own until the next prompt', () => {
  const turns = turnsOf([...FIRST_TURN, ['PreCompact', { trigger: 'manual' }], ['SessionStart', { source: 'compact' }], ['PostCompact', { trigger: 'manual' }]]);
  assert.equal(turns.length, 2);
  assert.deepEqual({ ...turns[1], events: [...turns[1].events] }, {
    prompt: null, compactions: 1, between: true, title: 'Between turns', events: ['PreCompact', 'SessionStart', 'PostCompact'],
  });
});

test('the next prompt takes the compaction into its turn', () => {
  const turns = turnsOf([...FIRST_TURN, ['PreCompact'], ['PostCompact'], ['UserPromptSubmit', { prompt: 'second' }], ['ModelStep'], ['Stop']]);
  assert.deepEqual([...turns.map(turn => turn.prompt)], ['first', 'second']);
  assert.equal(turns[1].compactions, 1);
  assert.deepEqual([...turns[1].events].slice(0, 3), ['PreCompact', 'PostCompact', 'UserPromptSubmit']);
});

test('a compaction inside a turn is counted in it, once for its PreCompact and PostCompact, and once if only one comes', () => {
  const turns = turnsOf([['UserPromptSubmit', { prompt: 'first' }], ['ModelStep'], ['PreCompact'], ['PostCompact'], ['ModelStep'], ['PostCompact'], ['Stop']]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].compactions, 2);
  assert.equal(turns[0].between, false);
});

// Claude Code sends a PreCompact when it starts a summary in the background, and works on; it sends another, with its
// PostCompact, when it compacts
test('a PreCompact the agent works on after, with no PostCompact, is no compaction', () => {
  const turns = turnsOf([
    ['UserPromptSubmit', { prompt: 'first' }], ['ModelStep'], ['PreCompact', { trigger: 'auto' }], ['PreToolUse'], ['Stop'],
    ['UserPromptSubmit', { prompt: '/compact' }], ['PreCompact', { trigger: 'manual' }], ['PostCompact', { trigger: 'manual' }],
  ]);
  assert.deepEqual([...turns.map(turn => turn.compactions)], [0, 1]);
});

test('of two PreCompacts with no PostCompact between them, the first is no compaction', () => {
  const turns = turnsOf([['UserPromptSubmit', { prompt: 'first' }], ['ModelStep'], ['PreCompact'], ['PreCompact'], ['PostCompact'], ['Stop']]);
  assert.equal(turns[0].compactions, 1);
});

test('a PreCompact with nothing after it yet is a compaction still running', () => {
  const turns = turnsOf([['UserPromptSubmit', { prompt: 'first' }], ['ModelStep'], ['PreCompact', { trigger: 'auto' }], ['SessionStart', { source: 'compact' }]]);
  assert.equal(turns[0].compactions, 1);
});

test('a PreCompact the agent stopped after leaves no "Between turns" turn', () => {
  const turns = turnsOf([...FIRST_TURN, ['PreCompact', { trigger: 'auto' }], ['SessionEnd']]);
  assert.deepEqual([...turns.map(turn => turn.title)], ['first']);
});

test('a subagent compacting its own context is not a compaction of the session', () => {
  const turns = turnsOf([['UserPromptSubmit', { prompt: 'first' }], ['ModelStep'], ['PreCompact', { agent_id: 'sub' }], ['PostCompact', { agent_id: 'sub' }], ['Stop']]);
  assert.equal(turns[0].compactions, 0);
});

test('a compaction with no PostCompact runs while its session is live, and not in a session that went quiet', () => {
  const sessions = new Map([['s', { activity: 'working' }]]);
  const context = load(vm.createContext({
    TEXT, turnBySeq: new Map(), toolGroupOfEvent: () => 'other', isProblemEvent: () => false, eventTime: event => Date.parse(event.ts),
    state: { sessions }, sessionActivity: session => session.activity, isLive: session => !session.silent, isQuietSession: session => ['idle', 'inactive', 'ended'].includes(session.activity),
  }), ['features/events/model/turns.js']);
  context.events = [...FIRST_TURN, ['PreCompact', { trigger: 'manual' }]].map(([event, data = {}], seq) => ({ event, data, seq, session_id: 's', ts: new Date(seq * 1000).toISOString() }));
  const running = () => vm.runInContext('isCompactionRunning(buildTurns(events).at(-1))', context);
  assert.equal(running(), true);
  sessions.get('s').activity = 'inactive';
  assert.equal(running(), false);
  Object.assign(sessions.get('s'), { activity: 'working', silent: true });
  assert.equal(running(), false, 'its agent is open, but nothing happened for 30 minutes');
});

test('a session start alone is still no turn', () => {
  assert.equal(turnsOf([['SessionStart'], ['InstructionsLoaded']]).length, 0);
});

// ---- the Context view
function contextHtml(items, order) {
  const context = load(vm.createContext({
    TEXT, contextOrder: order, collapsedContextTurns: new Set(), showBookkeeping: false, state: { selectedTurnKey: null }, turnBySeq: new Map(),
    contextView: { sessionId: 's' }, DEFAULT_AGENT: 'claude', agentOfSession: () => 'claude', agentName: String,
    escapeHtml: text => String(text), countOf: String, iconSvg: () => '', formatTime: () => 'T', formatCompactNumber: n => `${Math.round(n / 1000)}k`,
    textLength: text => String(text ?? '').length, callInputLength: () => 0, approxTokensLabel: () => '', itemSearchText: item => item.text || '',
    hookSeqsOfMessage: () => [], contextBadgeHtml: () => '', contextSizeInfo: () => null, markdownHtml: text => text, preText: text => `<pre>${text}</pre>`, fullToolOutputHtml: text => text,
    contextCardHtml: (id, kind, header, body) => `<div class="card ${kind}">${header}${body}</div>`, contextPreludeHtml: () => '', shorten: text => text,
  }), ['features/context/render/messages.js']);
  context.items = items;
  return vm.runInContext('contextMessagesHtml(items, "i", "")', context);
}

const step = ctx => ({ kind: 'step', ctx, out: 1, ts: '2026-12-02T10:00:00Z' });
const BETWEEN_TURNS = [
  { kind: 'user', text: 'first prompt' }, step(1000), { kind: 'text', text: 'done' },
  { kind: 'compact', trigger: 'manual', preTokens: 125000, postTokens: 16000 }, { kind: 'summary', text: 'THE SUMMARY' },
  { kind: 'user', text: 'second prompt' }, step(17000), { kind: 'text', text: 'ok' },
];
// the html between the turn boxes, and each turn box's own html
const sectionsOf = html => html.split(/<section[^>]*>|<\/section>/);

test('a compaction between turns stands between the turn boxes, with its summary and the tokens it left', () => {
  const html = contextHtml(BETWEEN_TURNS, 'old');
  const [before, firstTurn, between, secondTurn] = sectionsOf(html);
  assert.equal(before, '');
  assert.ok(firstTurn.includes('first prompt') && !firstTurn.includes('Compacted'));
  assert.match(between, /Compacted \(manual\) at 125k → 16k tokens/);
  assert.ok(between.indexOf('above was replaced') < between.indexOf('THE SUMMARY'), 'oldest first: the summary comes after the line');
  assert.ok(secondTurn.includes('second prompt') && !secondTurn.includes('THE SUMMARY'));
});

test('newest first, the summary comes above the line it is named in', () => {
  const between = sectionsOf(contextHtml(BETWEEN_TURNS, 'new'))[2];
  assert.ok(between.indexOf('THE SUMMARY') < between.indexOf('below was replaced'));
});

test('a /compact with nothing after it yet stands after the last turn', () => {
  const sections = sectionsOf(contextHtml(BETWEEN_TURNS.slice(0, 5), 'old'));
  assert.match(sections.at(-1), /Compacted \(manual\)/);
});

test('a compaction inside a turn stays in the turn box', () => {
  const html = contextHtml([
    { kind: 'user', text: 'first prompt' }, step(150000), { kind: 'compact', trigger: 'auto', preTokens: 150000 },
    { kind: 'summary', text: 'THE SUMMARY' }, step(20000), { kind: 'text', text: 'carried on' },
  ], 'old');
  const [before, turn, after] = sectionsOf(html);
  assert.equal(before + after, '');
  assert.ok(turn.includes('Compacted (auto)') && turn.includes('THE SUMMARY') && turn.includes('carried on'));
});

test('what a tool gave back is called a tool result, not something you wrote', () => {
  const html = contextHtml([{ kind: 'user', text: 'my words' }, step(1000), { kind: 'text', text: 'ok' }, { kind: 'orphan', text: 'from the tool' }], 'old');
  assert.equal(html.match(/ You /g).length, 1);
  assert.match(html, /class="cxw user"[^]*my words[^]*class="cxw output"[^]*from the tool/);
});
