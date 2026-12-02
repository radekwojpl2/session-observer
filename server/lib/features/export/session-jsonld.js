// One session as a JSON-LD document (GET /api/export?session=), for an agent to read and analyse: what the session
// was, what it cost, and its timeline (prompts, model replies and steps, tool calls with their results, and every
// other event). Terms come from schema.org where one fits, the rest from Session Observer's own vocabulary, which
// docs/export.md describes. Tool calls join their PreToolUse and their result into one node, and compactions their
// PreCompact and PostCompact. Every timeline node carries its turn, so a reader (or ?turns= and ?compaction=) can take
// the turns either side of a compaction.
'use strict';
const { VERSION } = require('../../building-blocks/config');
const { sessionSummary } = require('../sessions/sessions');
const { agentById } = require('../../agents/registry');

const VOCABULARY = 'https://github.com/radekwojpl2/session-observer/blob/main/docs/export.md#';
const JSON_VALUE = { '@type': '@json' };
const DATE_TIME = { '@type': 'xsd:dateTime' };

const CONTEXT = {
  '@version': 1.1,
  '@vocab': VOCABULARY, // a term not listed here is one of Session Observer's own
  so: VOCABULARY,
  schema: 'https://schema.org/',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  identifier: 'schema:identifier',
  name: 'schema:name',
  description: 'schema:description',
  text: 'schema:text',
  startTime: { '@id': 'schema:startTime', ...DATE_TIME },
  endTime: { '@id': 'schema:endTime', ...DATE_TIME },
  lastActivity: DATE_TIME,
  dateCreated: { '@id': 'schema:dateCreated', ...DATE_TIME },
  actionStatus: { '@id': 'schema:actionStatus', '@type': '@vocab' },
  parentSession: { '@type': '@id' },
  compaction: { '@type': '@id' },
  compactions: { '@container': '@list' },
  efforts: { '@container': '@list' },
  timeline: { '@container': '@list' },
  toolsCalled: { '@container': '@list' },
  toolCallIds: { '@container': '@list' },
  input: JSON_VALUE,
  output: JSON_VALUE,
  error: JSON_VALUE,
  details: JSON_VALUE,
  eventCounts: JSON_VALUE,
  toolUses: JSON_VALUE,
  skillUses: JSON_VALUE,
  mcpServerUses: JSON_VALUE,
  waitingFor: JSON_VALUE,
};

const ABOUT = 'One coding-agent session recorded by Session Observer. timeline lists, oldest first, the prompts, '
  + "the model's text and thinking, each model step with its tokens and cost, each tool call with its input and "
  + 'result, each compaction of the context, and every other event. Each timeline node has its turn: the prompt it '
  + 'follows (0 before the first). Long strings were cut short when recorded.';

// events that repeat others in the timeline (the reply as shown, and a batch of the tool rows already listed)
const REPEATS = new Set(['MessageDisplay', 'PostToolBatch']);
// fields every hook event repeats: the export says them once, on the session
const ENVELOPE_FIELDS = new Set(['session_id', 'transcript_path', 'cwd', 'scratchpad_dir', 'hook_event_name', 'prompt_id', 'permission_mode', 'effort', 'model']);

const urn = (...parts) => `urn:session-observer:${parts.map(encodeURIComponent).join(':')}`;
const sessionIri = session => urn('session', session.agent, session.id);

// drops undefined and null fields, so the document lists only what is known
function compact(node) {
  for (const key of Object.keys(node)) if (node[key] === undefined || node[key] === null) delete node[key];
  return node;
}

const withoutEnvelope = data => Object.fromEntries(Object.entries(data || {}).filter(([key]) => !ENVELOPE_FIELDS.has(key)));

function tokenUsage(tokens) {
  if (!tokens) return null;
  return compact({
    '@type': 'TokenUsage', inputTokens: tokens.input, outputTokens: tokens.output, cacheReadTokens: tokens.cache_read,
    cacheWriteTokens: tokens.cache_write, cacheWrite1hTokens: tokens.cache_write_1h, contextTokens: tokens.context,
  });
}

function toolCallNode(session, event, data) {
  return compact({
    '@id': data.tool_use_id ? urn('session', session.agent, session.id, 'call', data.tool_use_id) : undefined,
    '@type': ['ToolCall', 'schema:Action'],
    identifier: data.tool_use_id,
    tool: data.tool_name,
    startTime: event.ts,
    input: data.tool_input,
    actionStatus: 'schema:ActiveActionStatus',
    subagentId: data.agent_id,
  });
}

// a tool call's result, on the node its PreToolUse made (or on a node of its own when that start is missing)
function addToolResult(node, event, data) {
  const failed = event.event === 'PostToolUseFailure';
  node.endTime = event.ts;
  node.durationMs = event.duration_ms ?? data.duration_ms;
  node.actionStatus = failed ? 'schema:FailedActionStatus' : 'schema:CompletedActionStatus';
  if (node.input === undefined) node.input = data.tool_input;
  if (failed) {
    node.error = data.error;
    node.interrupted = data.is_interrupt;
  } else node.output = data.tool_response;
  return compact(node);
}

function modelStepNode(event, data) {
  return compact({
    '@type': 'ModelStep',
    identifier: data.msg_id,
    startTime: event.ts,
    model: data.model,
    effort: data.effort,
    stopReason: data.stop_reason,
    tokens: tokenUsage(data.tokens),
    costUsd: event.cost_usd ?? data.cost,
    toolsCalled: data.tools?.length ? data.tools : undefined,
    toolCallIds: data.tool_ids?.length ? data.tool_ids : undefined,
    subagentId: data.agent_id,
  });
}

function eventNode(event, data) {
  const details = withoutEnvelope(data);
  return compact({
    '@type': 'Event', eventName: event.event, category: event.category, startTime: event.ts,
    subagentId: data.agent_id, details: Object.keys(details).length ? details : undefined,
  });
}

function compactionNode(session, index, event, data, turn, contextBefore) {
  return compact({
    '@id': urn('session', session.agent, session.id, 'compaction', String(index)),
    '@type': 'Compaction',
    index,
    trigger: data.trigger,
    startTime: event.ts,
    customInstructions: data.custom_instructions || undefined,
    tokensBefore: data.tokens_before ?? contextBefore,
    turnBefore: turn,
  });
}

// a compaction's end: its PostCompact, with the summary the agent made (Claude Code's compact_summary)
function endCompaction(node, event, data, contextBefore) {
  if (node.startTime !== event.ts) {
    node.endTime = event.ts;
    node.durationMs = Date.parse(event.ts) - Date.parse(node.startTime);
  }
  node.trigger ??= data.trigger ?? undefined;
  if (data.tokens_before != null) node.tokensBefore = data.tokens_before; // what the agent reports, over the last step's
  else node.tokensBefore ??= contextBefore ?? undefined;
  node.summary = data.compact_summary || undefined;
  return compact(node);
}

// the timeline, and the compactions in it. A compaction's turnBefore is the turn it came in (0 before the first
// prompt) and its turnAfter the first turn after it; a compaction inside a turn has the rest of that turn after it too.
function timelineOf(session) {
  const timeline = [], compactions = [];
  const openCalls = new Map(); // tool_use_id → its node, until its result
  let turn = 0;
  let context = null; // the context the main agent's last step read
  let compacting = null; // the compaction between its PreCompact and its PostCompact
  const beforeTurn = [], beforeStep = []; // compactions waiting for the next prompt, and for the next step's context
  const add = node => { node.turn = turn; timeline.push(node); return node; };
  const startCompaction = (event, data) => {
    const node = add(compactionNode(session, compactions.length + 1, event, data, turn, context));
    compactions.push(node);
    beforeTurn.push(node);
    beforeStep.push(node);
    return node;
  };
  for (const event of session.events) {
    if (REPEATS.has(event.event)) continue;
    const data = event.data || {};
    switch (event.event) {
      case 'UserPromptSubmit':
        turn += 1;
        for (const node of beforeTurn.splice(0)) node.turnAfter = turn;
        add(compact({ '@type': 'Prompt', startTime: event.ts, text: data.prompt }));
        break;
      case 'ModelText':
        add(compact({ '@type': 'ModelText', startTime: event.ts, kind: data.kind, text: data.text, messageId: data.msg_id, subagentId: data.agent_id }));
        break;
      case 'ModelStep': {
        const node = add(modelStepNode(event, data));
        if (!data.agent_id && node.tokens?.contextTokens) {
          context = node.tokens.contextTokens;
          for (const compaction of beforeStep.splice(0)) compaction.contextTokensAfter = context;
        }
        break;
      }
      case 'PreToolUse': {
        const node = add(toolCallNode(session, event, data));
        if (data.tool_use_id) openCalls.set(data.tool_use_id, node);
        break;
      }
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        const open = data.tool_use_id && openCalls.get(data.tool_use_id);
        if (open) {
          openCalls.delete(data.tool_use_id);
          addToolResult(open, event, data);
        } else add(addToolResult(toolCallNode(session, event, data), event, data));
        break;
      }
      case 'PreCompact':
        compacting = startCompaction(event, data);
        break;
      case 'PostCompact':
        endCompaction(compacting || startCompaction(event, data), event, data, context);
        compacting = null;
        break;
      default:
        add(eventNode(event, data));
    }
  }
  return { timeline, compactions };
}

// ?turns=4, ?turns=3-5, ?turns=3- (to the end), or ?compaction=2 (the turn it came in to the turn after it): which
// part of the timeline to export. { error } when the query is malformed.
function exportOptions(params) {
  const turns = params.get('turns'), compaction = params.get('compaction');
  if (turns !== null && compaction !== null) return { error: 'give turns or compaction, not both' };
  if (turns !== null) {
    const match = /^(\d+)(?:-(\d*))?$/.exec(turns);
    if (!match) return { error: 'turns: a turn (4) or a range (3-5, 3-)' };
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : match[2] === '' ? Infinity : Number(match[2]);
    if (to < from) return { error: 'turns: the range ends before it starts' };
    return { turns: { from, to } };
  }
  if (compaction !== null) {
    if (!/^[1-9]\d*$/.test(compaction)) return { error: 'compaction: its number, from 1' };
    return { compaction: Number(compaction) };
  }
  return {};
}

// the part of the timeline the options ask for, and what the document says about it; null for a compaction the
// session does not have
function selectionOf(timeline, compactions, options) {
  let range = options.turns, compaction;
  if (options.compaction) {
    compaction = compactions[options.compaction - 1];
    if (!compaction) return null;
    range = { from: compaction.turnBefore, to: compaction.turnAfter ?? Infinity };
  }
  if (!range) return { timeline };
  const selected = timeline.filter(node => node.turn >= range.from && node.turn <= range.to);
  return {
    timeline: selected,
    selection: compact({
      '@type': 'TimelineSelection',
      fromTurn: range.from,
      toTurn: Number.isFinite(range.to) ? range.to : undefined,
      compaction: compaction?.['@id'],
      selectedNodes: selected.length,
      timelineNodes: timeline.length,
    }),
  };
}

function subagentNode(subagent) {
  return compact({
    '@type': 'Subagent', identifier: subagent.id, agentType: subagent.type || undefined, description: subagent.description || undefined,
    background: subagent.background, startTime: subagent.started, endTime: subagent.ended,
  });
}

const nonEmpty = map => (map && Object.keys(map).length ? map : undefined);

// the document, or null when the options name a compaction the session does not have
function sessionJsonLd(session, options = {}) {
  const { timeline: whole, compactions } = timelineOf(session);
  const selected = selectionOf(whole, compactions, options);
  if (!selected) return null;
  const summary = sessionSummary(session);
  const agent = agentById(summary.agent);
  const parent = summary.parent;
  return compact({
    '@context': CONTEXT,
    '@id': sessionIri(session),
    '@type': ['Session', 'schema:Conversation'],
    description: ABOUT,
    identifier: summary.id,
    name: summary.title || undefined,
    agent: compact({ '@type': 'schema:SoftwareApplication', identifier: summary.agent, name: agent?.name }),
    agentType: summary.agentType,
    parentSession: parent?.id && parent?.agent ? urn('session', parent.agent, parent.id) : undefined,
    workingDirectory: summary.cwd,
    transcriptPath: summary.transcript_path,
    model: summary.model,
    effort: summary.effort,
    efforts: summary.efforts?.length ? summary.efforts.map(level => level ?? 'default') : undefined, // null: the model's default
    permissionMode: summary.permission_mode,
    source: summary.source,
    startTime: summary.started,
    endTime: summary.ended ? summary.last : undefined,
    lastActivity: summary.last,
    status: summary.ended ? 'ended' : summary.busy ? 'working' : 'idle',
    endReason: summary.endReason,
    turns: summary.turns,
    modelSteps: summary.modelSteps,
    toolCalls: summary.toolCalls,
    failures: summary.failures,
    toolTimeMs: summary.toolMs,
    tokens: tokenUsage(summary.usage),
    costUsd: summary.cost?.usd,
    costComplete: summary.cost ? summary.cost.unpriced === 0 : undefined,
    context: summary.context ? compact({ '@type': 'ContextUsage', contextTokens: summary.context.tokens, contextWindow: summary.context.window, contextFill: summary.context.pct }) : undefined,
    eventCounts: nonEmpty(summary.counts),
    toolUses: nonEmpty(summary.tools),
    skillUses: nonEmpty(summary.skills),
    mcpServerUses: nonEmpty(summary.mcp),
    subagents: summary.subagentList?.length ? summary.subagentList.map(subagentNode) : undefined,
    compactions: compactions.length ? compactions.map(({ summary: _text, turn: _turn, ...rest }) => rest) : undefined, // summary: on the timeline node
    waitingFor: summary.needsYou?.length ? summary.needsYou : undefined,
    eventCount: summary.eventCount,
    dateCreated: new Date().toISOString(),
    generator: `Session Observer ${VERSION}`,
    selection: selected.selection,
    timeline: selected.timeline,
  });
}

module.exports = { sessionJsonLd, exportOptions, CONTEXT, VOCABULARY };
