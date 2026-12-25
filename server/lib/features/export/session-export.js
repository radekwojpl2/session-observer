// One session as one JSON document (GET /api/export?session=), for an agent to read and analyse: what the session
// was, what it cost, and its timeline (prompts, model replies and steps, tool calls with their results, and every
// other event). An agent is its reader, so it says each thing once and as briefly as it can: docs/export.md describes
// its fields. Tool calls join their PreToolUse and their result into one node, and compactions their PreCompact and
// PostCompact. Every timeline node carries its turn, so a reader (or ?turns= and ?compaction=) can take the turns
// either side of a compaction, and ?output=none leaves the tool output out.
'use strict';
/**
 * @import { Session, SessionEvent, SessionEventData, SessionSummary, Subagent } from '../sessions/session-types'
 * @import { CompactionFields, CompactionNode, ExportDocument, ExportOptions, Known, NodeFields, SentExport, TimelineNode, TokenCounts } from './export-types'
 */
const { VERSION } = require('../../building-blocks/config');
const { sessionSummary } = require('../sessions/sessions');
const { agentById } = require('../../agents/registry');

const FORMAT = 'session-observer-export/1';
const DOCS = 'https://github.com/radekwojpl2/session-observer/blob/main/docs/export.md';

const ABOUT = 'One coding-agent session recorded by Session Observer. timeline lists, oldest first, the prompts, '
  + "the model's text and thinking, each model step with its tokens and cost, each tool call with its input and "
  + 'result, each compaction of the context, and every other event. Each timeline node has its turn: the prompt it '
  + 'follows (0 before the first). inspect has links that open a turn or a tool call in the dashboard. Long strings '
  + 'were cut short when recorded.';

// events that repeat others in the timeline (the reply as shown, and a batch of the tool rows already listed)
const REPEATS = new Set(['MessageDisplay', 'PostToolBatch']);
// fields every hook event repeats: the export says them once, on the session
const ENVELOPE_FIELDS = new Set(['session_id', 'transcript_path', 'cwd', 'scratchpad_dir', 'hook_event_name', 'prompt_id', 'permission_mode', 'effort', 'model']);

// drops undefined and null fields, so the document lists only what is known
/**
 * @template {object} Node
 * @param {Node} node
 * @returns {Known<Node>}
 */
function compact(node) {
  const fields = /** @type {Record<string, unknown>} */ (node);
  for (const key of Object.keys(fields)) if (fields[key] === undefined || fields[key] === null) delete fields[key];
  return /** @type {Known<Node>} */ (node);
}

/** @type {(data: SessionEventData) => Record<string, unknown>} */
const withoutEnvelope = data => Object.fromEntries(Object.entries(data || {}).filter(([key]) => !ENVELOPE_FIELDS.has(key)));

/** @type {(tokens: TokenCounts | null | undefined) => { contextTokens?: unknown } | null} */
function tokenUsage(tokens) {
  if (!tokens) return null;
  return compact({
    inputTokens: tokens.input, outputTokens: tokens.output, cacheReadTokens: tokens.cache_read,
    cacheWriteTokens: tokens.cache_write, cacheWrite1hTokens: tokens.cache_write_1h, contextTokens: tokens.context,
  });
}

/** @type {(event: SessionEvent, data: SessionEventData) => NodeFields} */
function toolCallNode(event, data) {
  return compact({
    type: 'ToolCall',
    id: data.tool_use_id,
    tool: data.tool_name,
    startTime: event.ts,
    input: data.tool_input,
    status: 'running',
    subagentId: data.agent_id,
  });
}

// a tool call's result, on the node its PreToolUse made (or on a node of its own when that start is missing)
/** @type {(node: NodeFields, event: SessionEvent, data: SessionEventData) => NodeFields} */
function addToolResult(node, event, data) {
  const failed = event.event === 'PostToolUseFailure';
  node.endTime = event.ts;
  node.durationMs = event.duration_ms ?? data.duration_ms;
  node.status = failed ? 'failed' : 'completed';
  if (node.input === undefined) node.input = data.tool_input;
  if (failed) {
    node.error = data.error;
    node.interrupted = data.is_interrupt;
  } else node.output = data.tool_response;
  return compact(node);
}

/** @type {(event: SessionEvent, data: SessionEventData) => NodeFields} */
function modelStepNode(event, data) {
  return compact({
    type: 'ModelStep',
    messageId: data.msg_id,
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

/** @type {(event: SessionEvent, data: SessionEventData) => NodeFields} */
function eventNode(event, data) {
  const details = withoutEnvelope(data);
  return compact({
    type: 'Event', eventName: event.event, category: event.category, startTime: event.ts,
    subagentId: data.agent_id, details: Object.keys(details).length ? details : undefined,
  });
}

/** @type {(index: number, event: SessionEvent, data: SessionEventData, turn: number, contextBefore: unknown) => CompactionFields} */
function compactionNode(index, event, data, turn, contextBefore) {
  return compact({
    type: 'Compaction',
    index,
    trigger: data.trigger,
    startTime: event.ts,
    customInstructions: data.custom_instructions || undefined,
    tokensBefore: data.tokens_before ?? contextBefore,
    turnBefore: turn,
  });
}

// a compaction's end: its PostCompact, with the summary the agent made (Claude Code's compact_summary)
/** @type {(node: CompactionNode, event: SessionEvent, data: SessionEventData, contextBefore: unknown) => object} */
function endCompaction(node, event, data, contextBefore) {
  if (node.startTime !== event.ts) {
    node.endTime = event.ts;
    node.durationMs = Date.parse(event.ts) - Date.parse(node.startTime ?? '');
  }
  node.trigger ??= data.trigger ?? undefined;
  if (data.tokens_before != null) node.tokensBefore = data.tokens_before; // what the agent reports, over the last step's
  else node.tokensBefore ??= contextBefore ?? undefined;
  node.summary = data.compact_summary || undefined;
  return compact(node);
}

// the timeline, and the compactions in it. A compaction's turnBefore is the turn it came in (0 before the first
// prompt) and its turnAfter the first turn after it; a compaction inside a turn has the rest of that turn after it too.
/** @type {(session: Session) => { timeline: TimelineNode[], compactions: CompactionNode[] }} */
function timelineOf(session) {
  /** @type {TimelineNode[]} */
  const timeline = [];
  /** @type {CompactionNode[]} */
  const compactions = [];
  /** @type {Map<string, NodeFields>} */
  const openCalls = new Map(); // tool_use_id → its node, until its result
  let turn = 0;
  /** @type {unknown} */
  let context = null; // the context the main agent's last step read
  /** @type {CompactionNode | null} */
  let compacting = null; // the compaction between its PreCompact and its PostCompact
  /** @type {CompactionNode[]} */
  const beforeTurn = []; // compactions waiting for the next prompt
  /** @type {CompactionNode[]} */
  const beforeStep = []; // and for the next step's context
  /** @type {<Fields extends NodeFields>(fields: Fields) => Fields & { turn: number }} */
  const add = fields => { const node = Object.assign(fields, { turn }); timeline.push(node); return node; };
  /** @type {(event: SessionEvent, data: SessionEventData) => CompactionNode} */
  const startCompaction = (event, data) => {
    const node = add(compactionNode(compactions.length + 1, event, data, turn, context));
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
        add(compact({ type: 'Prompt', startTime: event.ts, text: data.prompt }));
        break;
      case 'ModelText':
        add(compact({ type: 'ModelText', startTime: event.ts, kind: data.kind, text: data.text, messageId: data.msg_id, subagentId: data.agent_id }));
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
        const node = add(toolCallNode(event, data));
        if (data.tool_use_id) openCalls.set(data.tool_use_id, node);
        break;
      }
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        const open = data.tool_use_id && openCalls.get(data.tool_use_id);
        if (data.tool_use_id && open) {
          openCalls.delete(data.tool_use_id);
          addToolResult(open, event, data);
        } else add(addToolResult(toolCallNode(event, data), event, data));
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
// part of the timeline to export; ?output=none: without the tool output. { error } when the query is malformed.
/** @type {(params: URLSearchParams) => ExportOptions & { error?: string }} */
function exportOptions(params) {
  const turns = params.get('turns'), compaction = params.get('compaction'), output = params.get('output');
  /** @type {ExportOptions} */
  const options = {};
  if (output !== null) {
    if (output !== 'none' && output !== 'full') return { error: 'output: none or full' };
    options.withoutOutput = output === 'none';
  }
  if (turns !== null && compaction !== null) return { error: 'give turns or compaction, not both' };
  if (turns !== null) {
    const match = /^(\d+)(?:-(\d*))?$/.exec(turns);
    if (!match) return { error: 'turns: a turn (4) or a range (3-5, 3-)' };
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : match[2] === '' ? Infinity : Number(match[2]);
    if (to < from) return { error: 'turns: the range ends before it starts' };
    options.turns = { from, to };
  }
  if (compaction !== null) {
    if (!/^[1-9]\d*$/.test(compaction)) return { error: 'compaction: its number, from 1' };
    options.compaction = Number(compaction);
  }
  return options;
}

// the part of the timeline the options ask for, and what the document says about it; null for a compaction the
// session does not have
/** @type {(timeline: TimelineNode[], compactions: CompactionNode[], options: ExportOptions) => { timeline: TimelineNode[], selection?: object } | null} */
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
      fromTurn: range.from,
      toTurn: Number.isFinite(range.to) ? range.to : undefined,
      compaction: compaction?.index,
      selectedNodes: selected.length,
      timelineNodes: timeline.length,
    }),
  };
}

// ?output=none: each tool call's output gives way to its length, so a reader sees which ones to fetch whole
/** @type {(timeline: TimelineNode[]) => void} */
function withoutToolOutput(timeline) {
  for (const node of timeline) {
    if (node.type !== 'ToolCall' || node.output === undefined) continue;
    node.outputChars = typeof node.output === 'string' ? node.output.length : JSON.stringify(node.output).length;
    delete node.output;
  }
}

/** @type {(subagent: Subagent) => object} */
function subagentNode(subagent) {
  return compact({
    id: subagent.id, agentType: subagent.type || undefined, description: subagent.description || undefined,
    background: subagent.background, startTime: subagent.started, endTime: subagent.ended,
  });
}

// the turn each event is in, by its seq (0 before the first prompt)
/** @type {(session: Session) => Map<number, number>} */
function turnsBySeq(session) {
  const turns = new Map();
  let turn = 0;
  for (const event of session.events) {
    if (event.event === 'UserPromptSubmit') turn += 1;
    turns.set(event.seq, turn);
  }
  return turns;
}

// the commits it made and the PRs it worked on (features/git), each with the turn that made it; a commit's folder only
// when it is not the working directory
/** @type {(session: Session, summary: SessionSummary) => object | undefined} */
function gitWorkOf(session, summary) {
  const git = summary.git;
  if (!git || (!git.commits.length && !git.prs.length)) return undefined;
  const turns = turnsBySeq(session);
  return compact({
    commits: git.commits.length ? git.commits.map(commit => compact({
      sha: commit.sha, subject: commit.subject, branch: commit.branch, time: commit.time, turn: turns.get(commit.seq),
      folder: commit.folder !== summary.cwd ? commit.folder : undefined,
    })) : undefined,
    pullRequests: git.prs.length ? git.prs.map(pr => compact({
      number: pr.number, repo: pr.repo, url: pr.url, turn: turns.get(pr.seq),
    })) : undefined,
  });
}

/** @type {(map: Record<string, number>) => Record<string, number> | undefined} */
const nonEmpty = map => (map && Object.keys(map).length ? map : undefined);

// the document, or null when the options name a compaction the session does not have
/** @type {(session: Session, options?: ExportOptions) => ExportDocument | null} */
function sessionExport(session, options = {}) {
  const { timeline: whole, compactions } = timelineOf(session);
  const selected = selectionOf(whole, compactions, options);
  if (!selected) return null;
  if (options.withoutOutput) withoutToolOutput(selected.timeline);
  const summary = sessionSummary(session);
  const agent = agentById(summary.agent);
  const parent = summary.parent;
  return compact({
    format: FORMAT,
    about: ABOUT,
    docs: DOCS,
    id: summary.id,
    title: summary.title || undefined,
    agent: compact({ id: summary.agent, name: agent?.name }),
    agentType: summary.agentType,
    parentSession: parent?.id && parent?.agent ? { agent: parent.agent, id: parent.id } : undefined,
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
    tags: summary.tags?.length ? summary.tags : undefined, // the kind of work it is (features/tags)
    tagsSetBy: summary.tags?.length ? summary.tagInfo?.by : undefined, // "model" or "you"
    turns: summary.turns,
    modelSteps: summary.modelSteps,
    toolCalls: summary.toolCalls,
    failures: summary.failures,
    toolTimeMs: summary.toolMs,
    tokens: tokenUsage(summary.usage),
    costUsd: summary.cost?.usd,
    costComplete: summary.cost ? summary.cost.unpriced === 0 : undefined,
    context: summary.context ? compact({ contextTokens: summary.context.tokens, contextWindow: summary.context.window, contextFill: summary.context.pct }) : undefined,
    eventCounts: nonEmpty(summary.counts),
    toolUses: nonEmpty(summary.tools),
    skillUses: nonEmpty(summary.skills),
    mcpServerUses: nonEmpty(summary.mcp),
    subagents: summary.subagentList?.length ? summary.subagentList.map(subagentNode) : undefined,
    compactions: compactions.length ? compactions.map(({ type: _type, summary: _text, turn: _turn, ...rest }) => rest) : undefined, // summary: on the timeline node
    waitingFor: summary.needsYou?.length ? summary.needsYou : undefined,
    git: gitWorkOf(session, summary),
    eventCount: summary.eventCount,
    exportedAt: new Date().toISOString(),
    generator: `Session Observer ${VERSION}`,
    selection: selected.selection,
    toolOutput: options.withoutOutput ? 'omitted' : undefined,
    timeline: selected.timeline,
  });
}

// Where the dashboard shows a turn or a tool call: link templates a reader fills with a node's turn or id, to give its
// evidence as links a person can open. Said once, in the header, so no node pays for it. The server adds them as it
// answers (export-endpoints.js), as only it knows the address it was asked on.
/** @type {(document: ExportDocument, origin: string) => SentExport} */
function withInspectLinks(document, origin) {
  const page = `${origin}/?layout=route#session=${encodeURIComponent(document.id)}`;
  const { format, about, docs, ...rest } = document;
  return { format, about, docs, inspect: { turn: `${page}&turn={turn}`, toolCall: `${page}&tool={id}` }, ...rest };
}

module.exports = { sessionExport, exportOptions, withInspectLinks, FORMAT };
