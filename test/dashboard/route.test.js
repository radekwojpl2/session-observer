'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('repeated subagent starts keep their lane and a restart gets a separate branch', () => {
  const agent = { agent_id: 'same-id', agent_type: 'Explore' };
  const call = description => ({ tool_name: 'Agent', tool_input: { description } });
  const events = [
    ['PreToolUse', call('first task')],
    ['SubagentStart', agent],
    ['ModelStep', { ...agent, subagent: true }],
    ['PreToolUse', call('second task')],
    ['SubagentStart', agent],
    ['SubagentStop', agent],
    ['SubagentStart', agent],
    ['ModelText', { ...agent, subagent: true, text: 'second branch text' }],
    ['SubagentStop', agent],
    ['Stop', {}],
  ].map(([event, data], seq) => ({ event, data, seq, ts: new Date(seq * 1000).toISOString() }));
  const turn = { key: 'test:1', start: events[0].ts, events };
  const context = vm.createContext({
    turn, activity: { runningTools: new Map(), runningSubagents: new Map() },
    eventTime: event => Date.parse(event.ts), eventTooltip: () => '', toolGroupOfEvent: () => null,
    firstTechOfEvent: () => null, techsOfEvent: () => [], toolDisplayName: name => name,
    toolArgument: () => '', isSubagentCall: name => name === 'Agent', formatDuration: String,
    TEXT: { subagentLc: 'subagent', backX: String },
  });
  for (const file of ['model.js', 'render/draw.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../../server/dashboard/features/route', file), 'utf8');
    vm.runInContext(source, context, { filename: file });
  }
  const result = vm.runInContext(`
    updateOpenTurns([turn], turn);
    const { stops, models } = collectRouteStops([turn], 10000);
    const rows = layoutRows([turn], stops, 160);
    const height = placeRowsVertically(rows, stops, routeLinks(stops));
    const { branches } = models.get(turn.key);
    const forkStops = stops.filter(stop => stop.startsBranch);
    ({ height, branches, forkStops, laneKeys: new Set(forkStops.map(lineKeyOfStop)),
      finiteStops: stops.every(stop => Number.isFinite(stop.lane) && Number.isFinite(stop.y)),
      firstStepText: stops.find(stop => stop.isStep).text });
  `, context);
  assert.equal(result.branches.length, 2);
  assert.deepEqual(Array.from(result.forkStops, stop => stop.detail), ['first task', 'second task']);
  assert.equal(result.laneKeys.size, 2);
  assert.equal(result.firstStepText, undefined, 'text from the restarted branch must not attach to the first branch');
  assert.ok(result.finiteStops);
  assert.ok(Number.isFinite(result.height));
});

test("a turn divider's prompt stops short of the thinking level badge when the turn has no context badge", () => {
  const turn = { key: 'test:1', start: '2026-11-29T10:00:00.000Z', prompt: 'refactor the whole parser '.repeat(8), events: [
    { event: 'UserPromptSubmit', seq: 0, ts: '2026-11-29T10:00:00.000Z', data: { prompt: 'refactor' } },
  ] };
  const BADGE_WIDTH = 64;
  const context = vm.createContext({
    turn, state: { sessions: new Map() }, TEXT: { turnN: n => `Turn ${n}`, sessionStart: 'Session start' },
    turnEffort: () => 'xhigh', turnNameOf: () => '',
    effortBadgeSvg: (level, rightX) => ({ svg: `<g class="effsv" data-left="${rightX - BADGE_WIDTH}"></g>`, width: BADGE_WIDTH }),
    contextBadgeSvg: () => '', contextBadgeWidth: () => 0, escapeHtml: text => text, stripTags: text => text, shorten: text => text,
    formatTime: () => '10:00:00', countOf: (count, word) => `${count} ${word}s`,
    truncateToColumns: (text, columns) => (text.length > columns ? text.slice(0, columns - 1) + '…' : text),
  });
  for (const file of ['model.js', 'render/draw.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../../server/dashboard/features/route', file), 'utf8');
    vm.runInContext(source, context, { filename: file });
  }
  const divider = boxWidth => vm.runInContext(`(() => {
    const usableWidth = Math.max(160, ${boxWidth} - 2 * ROUTE.sidePadding - 30), fullWidth = usableWidth + 2 * ROUTE.sidePadding;
    const svg = turnDividerSvg({ dividerTurn: turn, dividerY: 0, collapsed: false },
      { focused: turn, pinned: null, sessionTurns: [turn], models: new Map(), usableWidth, fullWidth });
    return { svg, labelX: DIVIDER.labelX, charWidth: DIVIDER.charWidth };
  })()`, context);
  assert.equal(vm.runInContext('turnContextInfo([turn], turn)', context), null, 'the turn has no context badge');
  assert.equal(vm.runInContext('turnContextInfo([turn], turn)', context), null, 'the turn has no context badge');
  // the label: "Turn n" and the time and prompt after it (two tspans, a space apart)
  const labelOf = svg => [...svg.match(/<text x="[^"]*" y="[^"]*">(.*?)<\/text>/)[1].matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)]
    .map(match => match[1]).join(' ');
  for (const boxWidth of [500, 700, 900]) {
    const { svg, labelX, charWidth } = divider(boxWidth);
    const label = labelOf(svg);
    const badgeLeft = Number(svg.match(/data-left="([^"]*)"/)[1]);
    assert.ok(labelX + label.length * charWidth <= badgeLeft, `at ${boxWidth}px the label (${label.length} columns) runs under the badge at ${badgeLeft}px`);
  }
  // a wide panel: the prompt keeps its fixed columns, less the badge's
  const wide = labelOf(divider(2400).svg);
  assert.ok(wide.length > 90, 'a wide panel still shows a long prompt');
});
