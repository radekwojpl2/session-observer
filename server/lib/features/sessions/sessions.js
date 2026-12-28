// The sessions held in memory: each one's events and running totals, updated as events arrive.
// ingest() takes each event in and calls the trackers in tracking/, which each keep one part of the session up to date.
'use strict';
/** @import { ActiveSpan, ModelSummary, Session, Sessions, SessionEvent, SessionEventData, SessionSummary, TagFields } from './session-types' */
const { MAX_EVENTS_PER_SESSION } = require('../../building-blocks/config');
const { effortLevel } = require('../../building-blocks/event-contract');
const { record, str } = require('../../building-blocks/json-guards');
const { DEFAULT_AGENT, toolsWithRole, agentServer } = require('../../agents/registry');
const { newSessionCost, addStepCost } = require('../cost/step-cost');
const { isPinned } = require('./pins-repository');
const { summaryOf } = require('../summaries/summaries-repository');
const { tagsOf } = require('../tags/tags-repository');
const { categoryOf, QUESTION_TOOLS, SUBAGENT_TOOLS } = require('./tracking/event-categories');
const { trackNeedsYou } = require('./tracking/needs-you');
const { trackSubagents } = require('./tracking/subagent-list');
const { trackParents, parentOf } = require('./tracking/session-links');
const { contextUsage } = require('./tracking/observed-context');
const { noteEffort, noteDefaultEffort } = require('./tracking/effort');
const { addStepToSlot, addPromptToSlot } = require('./tracking/usage-slots');
const { trackGitWork } = require('../git/git-calls');
const { canFocusWindows, canPictureWindows } = require('../../building-blocks/agent-window');

const TITLE_MAX = 140; // characters kept of the session's names: the first prompt's start, and the agent's name
const REPLY_MAX = 240; // characters kept of its last reply's first line
/** @type {Sessions} */
const sessions = new Map(); // session id → session
let lastSeq = 0;
// the tools that start a subagent; omp's task runs each one in a session of its own, linked to the call
const SUBAGENT_CALL_TOOLS = toolsWithRole('subagentCall');

/** @type {(id: string) => Session} */
function newSession(id) {
  return {
    // scratchpad: the agent's own folder for the session's temporary files, when it names one (features/left-behind)
    id, agent: DEFAULT_AGENT, cwd: null, scratchpad: null, started: null, last: null, ended: false, endReason: null,
    model: null, permission_mode: null, transcript_path: null, source: null,
    // the agent's process and when it started, from its newest SessionStart (none there: unknown; building-blocks/agent-window.js)
    // processGone: the server found that process ended; processTakenOver: a newer session started in it, and this one has
    // had no event since (sessions-service.js checkAgentProcesses)
    pid: null, pidStarted: null, pidAt: null, processGone: false, processTakenOver: false, endedAt: null,
    // the thinking level now, and each one it ran at, in order (one entry per change; null: back to the model's default)
    effort: null, efforts: [],
    lastPrompt: null, // the start of the newest prompt you sent (its agent can start a turn itself: promptAt is that one's too)
    activeSpans: [], // when it was active: [start, end] in ms, apart where nothing happened for QUIET_GAP_MS
    lastReply: null, // the first line of the reply its last turn ended with; none while a turn runs
    // its names: the start of its first prompt, and the name its agent gave it (setAgentTitle). The API's `title` is
    // the agent's name, or else the first prompt (sessionSummary).
    firstPrompt: null, agentTitle: null, turns: 0, busy: false, subagents: 0, lastTool: null, promptAt: null,
    agentType: null, // the name its agent gave it (an omp subagent's, from the task call that started it)
    counts: {}, tools: {}, skills: {}, mcp: {}, agents: {},
    toolMs: 0, toolCalls: 0, failures: 0, failedCalls: 0, modelSteps: 0,
    usage: { input: 0, output: 0, cache_read: 0, cache_write: 0, turns: 0, models: {} },
    cost: newSessionCost(), // what its model steps cost: { usd, priced, unpriced, reported } (features/cost)
    usageSlots: {}, // slot start (ms) → { prompts, models: { model → its cost and tokens } }, per 15 minutes (tracking/usage-slots.js)
    context: null, observedContext: null,
    contextCrossings: [], // each time the context filled past a threshold: [{ threshold, tokens, window, pct, change, seq, ts }]
    needsYou: [],     // what it waits on you for: [{ kind: permission | question | mcp, tool, text, since, agentId }]
    subagentList: [], // [{ id, type, callId, description, background, started, ended }]
    parentCandidates: null, // the agent sessions it may have been started from: [{ agent, id, callId }] (session-links.js)
    events: [],
    droppedEvents: 0, // its oldest events, dropped to keep MAX_EVENTS_PER_SESSION (its log file still has them)
    // its newest InstructionsLoaded, which outlives the older events trimmed away: pi and omp record the system prompt
    // there only when it changes, often once, at the start
    latestInstructions: null,
    pendingToolStarts: new Map(), // tool_use_id → when the call started (ms), until its result arrives
    subagentDescriptionsWaiting: [], // what each subagent call asked, and whether it runs in the background, until its SubagentStart
    subagentCalls: new Set(), // the ids of its calls that start subagents, to count the sessions they started
    // the programs that still run after its agent stopped, for its badge: [{ pid, started }] (features/processes)
    leftRunning: [],
    git: null, // the commits it made and the PRs it worked on: { commits, prs } (features/git), null: none
    gitCalls: new Map(), // its `git commit` calls, until their results (features/git/git-calls.js)
    gitLookups: [], // its finished `git commit` calls, until features/git/git-service.js finds their commits
  };
}

/** @type {(id: string) => Session} */
function sessionFor(id) {
  let session = sessions.get(id);
  if (!session) {
    session = newSession(id);
    sessions.set(id, session);
  }
  return session;
}

/** @type {(counts: Record<string, number>, key: string) => void} */
const increment = (counts, key) => { counts[key] = (counts[key] || 0) + 1; };

// the most telling argument of a tool call, for the sessions list's "last:" line
/** @type {(data: SessionEventData) => unknown} */
function mainToolArgument(data) {
  const input = record(data.tool_input);
  return input.command || input.file_path || input.path || input.pattern || input.url || input.query || input.skill || input.description || '';
}

// events almost always arrive in order; model steps from the transcript can be slightly late
/** @type {(events: SessionEvent[], event: SessionEvent) => void} */
function insertByTime(events, event) {
  let index = events.length;
  while (index > 0 && events[index - 1].ts > event.ts) index--;
  events.splice(index, 0, event);
}

// Adds a moment to the stretches a session was active in. Events can come out of order (a transcript is read later), so
// one can join two stretches.
const QUIET_GAP_MS = 15 * 60e3, ACTIVE_SPANS_MAX = 60;
/** @type {(session: Session, at: number) => void} */
function noteActive(session, at) {
  if (!Number.isFinite(at)) return;
  const spans = session.activeSpans, last = spans[spans.length - 1];
  if (last && at >= last[0] && at <= last[1] + QUIET_GAP_MS) { last[1] = Math.max(last[1], at); return; }
  /** @param {ActiveSpan} span */
  const near = span => at >= span[0] - QUIET_GAP_MS && at <= span[1] + QUIET_GAP_MS;
  const joined = spans.filter(near);
  /** @type {ActiveSpan} */
  const span = [Math.min(at, ...joined.map(each => each[0])), Math.max(at, ...joined.map(each => each[1]))];
  session.activeSpans = [...spans.filter(each => !near(each)), span].sort((a, b) => a[0] - b[0]);
  if (session.activeSpans.length > ACTIVE_SPANS_MAX) { // the two oldest count as one
    const [first, second, ...rest] = session.activeSpans;
    session.activeSpans = [[first[0], second[1]], ...rest];
  }
}

/** @type {(session: Session, event: SessionEvent, data: SessionEventData) => void} */
function updateSessionFields(session, event, data) {
  noteActive(session, Date.parse(event.ts));
  if (!session.started || event.ts < session.started) session.started = event.ts;
  if (!session.last || event.ts > session.last) session.last = event.ts;
  if (data.cwd) session.cwd = data.cwd;
  const scratchpad = agentServer(session.agent)?.scratchpadOf?.(data);
  if (scratchpad && typeof scratchpad === 'string') session.scratchpad = scratchpad;
  // a subagent's events carry the main transcript too: it is taken only while the session has none
  if (data.transcript_path && (!data.agent_transcript_path || !session.transcript_path)) session.transcript_path = data.transcript_path;
  if (data.permission_mode) session.permission_mode = data.permission_mode;
  // a subagent's model request names the subagent's model, not the session's
  if (data.model && data.agent_id == null) session.model = typeof data.model === 'string' ? data.model : (str(record(data.model).id) || str(record(data.model).display_name) || session.model);
  if (data.to_model) session.model = data.to_model;
  // the thinking level the main agent runs at (a subagent can run at its own)
  // (effort: null says it runs at the model's default; no effort at all says nothing)
  if (data.agent_id == null && !data.subagent) {
    if (data.effort === null) noteDefaultEffort(session);
    else noteEffort(session, effortLevel(data.effort));
  }
}

/** @type {(text: unknown) => string} */
const oneLine = text => String(text).replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);

// the first line of a reply with words in it, without its markdown marks; null: none
/** @type {(text: unknown) => string | null} */
function firstLine(text) {
  if (typeof text !== 'string') return null;
  const lines = text.split('\n').map(line => line.replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, '').replace(/\*\*|__|`/g, '').trim());
  return lines.find(line => /[\p{L}\p{N}]/u.test(line))?.slice(0, REPLY_MAX) || null;
}

// the name the agent gave the session (a SessionTitle event, or the agent's own file: agents/kit/sessions.js). The
// newest one counts; an empty one changes nothing. Returns whether the name changed.
/** @type {(session: Session, title: unknown) => boolean} */
function setAgentTitle(session, title) {
  const name = typeof title === 'string' ? oneLine(title) : '';
  if (!name || name === session.agentTitle) return false;
  session.agentTitle = name;
  return true;
}

/** @type {(session: Session, event: SessionEvent, data: SessionEventData) => void} */
function updateLifecycle(session, event, data) {
  switch (event.event) {
    case 'SessionStart':
      // the hook writes a SessionStart late (it looks for the agent's process first): one from before the end does not
      // start the session again
      if (!session.endedAt || event.ts >= session.endedAt) session.ended = false;
      session.source = data.source || session.source;
      if (typeof data.agent_type === 'string' && data.agent_type) session.agentType = data.agent_type;
      break;
    case 'SessionEnd':
      session.ended = true;
      if (!session.endedAt || event.ts > session.endedAt) session.endedAt = event.ts;
      session.busy = false;
      session.endReason = data.reason || null;
      session.pendingToolStarts.clear();
      break;
    case 'UserPromptSubmit': {
      const isYours = !data.prompt || !agentServer(session.agent)?.isOwnPrompt?.(String(data.prompt));
      session.turns++;
      session.busy = true;
      if (!session.promptAt || event.ts > session.promptAt) {
        session.promptAt = event.ts;
        session.lastReply = null;
        if (isYours) session.lastPrompt = data.prompt ? oneLine(data.prompt) : null;
      }
      if (!session.firstPrompt && data.prompt && isYours) session.firstPrompt = oneLine(data.prompt);
      break;
    }
    case 'SessionTitle': setAgentTitle(session, data.title); break;
    case 'Stop':
    case 'StopFailure':
      if (event.event === 'StopFailure' && data.agent_id != null) break; // a subagent's turn failed: the main one goes on
      if (!session.promptAt || event.ts >= session.promptAt) session.lastReply = firstLine(data.last_assistant_message);
      session.busy = false;
      session.pendingToolStarts.clear();
      break;
    case 'Interrupt':
      // read from the transcript, which can come after later prompts (a restart reads it all again): an older
      // interrupt ends nothing that runs now
      if (session.promptAt && event.ts < session.promptAt) break;
      session.busy = false;
      session.pendingToolStarts.clear();
      break;
    case 'SubagentStart': session.subagents++; break;
    case 'ModelStep': session.modelSteps++; break;
  }
}

/** @type {(session: Session, event: SessionEvent, data: SessionEventData, tool: string) => void} */
function countToolCall(session, event, data, tool) {
  const input = record(data.tool_input);
  session.toolCalls++;
  increment(session.tools, tool);
  session.lastTool = { name: tool, arg: String(mainToolArgument(data)).slice(0, 200), ts: event.ts };
  if (tool === 'Skill') increment(session.skills, String(input.skill || input.name || '?'));
  if (tool.startsWith('mcp__')) increment(session.mcp, tool.split('__')[1] || '?');
  if (SUBAGENT_TOOLS.has(tool)) increment(session.agents, String(input.subagent_type || input.description || tool));
  if (data.tool_use_id) session.pendingToolStarts.set(data.tool_use_id, Date.parse(event.ts));
  if (data.tool_use_id && SUBAGENT_CALL_TOOLS.has(tool)) session.subagentCalls.add(data.tool_use_id);
}

// a tool result: how long the call took, from its PreToolUse. A question's time is the time it waited on you: not
// time in tools
/** @type {(session: Session, event: SessionEvent, data: SessionEventData, toolUseId: string) => void} */
function timeToolResult(session, event, data, toolUseId) {
  const startedAt = session.pendingToolStarts.get(toolUseId);
  if (!startedAt) return;
  event.duration_ms = Date.parse(event.ts) - startedAt;
  if (!QUESTION_TOOLS.has(data.tool_name)) session.toolMs += event.duration_ms;
  session.pendingToolStarts.delete(toolUseId);
}

// takes one event into its session; returns the session
/** @type {(event: SessionEvent) => Session} */
function ingest(event) {
  event.seq = ++lastSeq;
  event.category = categoryOf(event);
  const data = event.data || {};
  const session = sessionFor(event.session_id);
  // every event says which agent it is from: the hook's own, or its session's (for events made from a transcript)
  if (event.agent) session.agent = event.agent;
  else event.agent = session.agent;
  // each start of the agent is a new process: one that names none leaves it unknown, not the last one's
  if (event.event === 'SessionStart' && (!session.pidAt || event.ts >= session.pidAt)) {
    session.pid = event.pid || null; session.pidStarted = event.pidStarted || null; session.pidAt = event.ts; session.processGone = false; session.processTakenOver = false;
  }

  updateSessionFields(session, event, data);
  increment(session.counts, event.category);
  updateLifecycle(session, event, data);
  if (event.event === 'ModelStep') {
    addStepCost(session, event);
    addStepToSlot(session, event);
  }
  if (event.event === 'UserPromptSubmit') addPromptToSlot(session, event);
  if (event.event === 'PreToolUse' && data.tool_name) countToolCall(session, event, data, data.tool_name);
  if ((event.event === 'PostToolUse' || event.event === 'PostToolUseFailure') && data.tool_use_id) timeToolResult(session, event, data, data.tool_use_id);
  if (event.category === 'error') session.failures++; // a failed call, or a turn that ended with an error
  if (event.event === 'PostToolUseFailure') session.failedCalls++;
  trackNeedsYou(session, event, data);
  trackSubagents(session, event, data);
  trackGitWork(session, event, data);
  if (trackParents(session, event)) session.parentsChanged = true; // the server sends its parents' summaries again
  if (event.event === 'InstructionsLoaded' && !(session.latestInstructions && session.latestInstructions.ts > event.ts)) session.latestInstructions = event;

  insertByTime(session.events, event);
  if (session.events.length > MAX_EVENTS_PER_SESSION) session.droppedEvents += session.events.splice(0, session.events.length - MAX_EVENTS_PER_SESSION).length;
  return session;
}

// the subagents a session started that run in sessions of their own (omp): the sessions one of its subagent calls
// started. A session started from a shell call (claude -p from Codex) is no subagent.
/** @type {(session: Session) => number} */
function subagentSessionCount(session) {
  if (!session.subagentCalls.size) return 0;
  let count = 0;
  for (const other of sessions.values()) {
    if (other !== session && (other.parentCandidates || []).some(parent => parent.id === session.id && parent.callId !== null && session.subagentCalls.has(parent.callId))) count++;
  }
  return count;
}

// what the model said of the session, as the page shows it, or null: { model, result: { turn, at, outcome, line, about },
// progress: { turn, at, headline, task, steps: [{ text, now }] }, turns: [{ promptAt, name }] } (features/summaries)
/** @type {(sessionId: string) => ModelSummary | null} */
function modelSummaryOf(sessionId) {
  const summary = summaryOf(sessionId);
  if (!summary) return null;
  /** @type {<Part extends { upTo: string | null }>(value?: Part) => Omit<Part, 'upTo'> | null} */
  const part = value => { if (!value) return null; const { upTo: _upTo, ...shown } = value; return shown; };
  return { model: summary.model ?? null, result: part(summary.result), progress: part(summary.progress), turns: (summary.turns || []).map(({ promptAt, name }) => ({ promptAt, name })) };
}

// the kind of work it is (features/tags): { tags: [<tag id>], tagInfo: { by, turn, at, model } | null }
/** @type {(sessionId: string) => TagFields} */
function tagFieldsOf(sessionId) {
  const entry = tagsOf(sessionId);
  if (!entry) return { tags: [], tagInfo: null };
  return { tags: entry.tags, tagInfo: { by: entry.by, turn: entry.turn, at: entry.at, model: entry.model } };
}

// its agent's process is known and still open: not ended, not gone, and not taken over by a newer session
/** @type {(session: Session) => boolean} */
const isAgentOpen = session => !!session.pid && !!session.pidStarted && !session.processGone && !session.processTakenOver && !session.ended;

// what the API sends for a session: everything but its events and the calls in flight, with the session that started it
/** @type {(session: Session) => SessionSummary} */
function sessionSummary(session) {
  const { events, usageSlots, latestInstructions, pendingToolStarts, subagentDescriptionsWaiting, parentCandidates, subagentCalls, parentsChanged, gitCalls, gitLookups, pid, pidStarted, pidAt, processGone, processTakenOver, endedAt, leftRunning, ...fields } = session;
  const agentOpen = isAgentOpen(session);
  return {
    ...fields, title: session.agentTitle || session.firstPrompt, subagents: session.subagents + subagentSessionCount(session), pinned: isPinned(session.id), context: contextUsage(session),
    parent: parentOf(session, sessions), eventCount: events.length, running: pendingToolStarts.size,
    modelSummary: modelSummaryOf(session.id), // what it does, from the optional model (features/summaries), or null
    ...tagFieldsOf(session.id), // what kind of work it is (features/tags)
    leftRunning: leftRunning.length, // how many programs it left running
    agentOpen, // false: closed, or not known (no process on Linux)
    agentGone: !!session.processGone || !!session.processTakenOver, // known to be closed
    canFocus: canFocusWindows && agentOpen, // the dashboard's Focus button (features/sessions/sessions-service.js)
    canPicture: canPictureWindows && agentOpen, // its window on Home (the same)
  };
}

module.exports = { QUIET_GAP_MS, sessions, ingest, isAgentOpen, sessionSummary, setAgentTitle };
