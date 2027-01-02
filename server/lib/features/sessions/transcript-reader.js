// The agents' own session files, read alongside their hook events. Hooks don't see everything (individual model
// calls, what the model wrote, a call refused at its prompt), so each agent's server hooks
// (agents/<agent>/server.js) name the files to read (sessionFiles) and turn each line into events
// (readSessionFileRow): Claude Code reads its transcripts, Codex its rollout file. An agent that reports its model
// requests in its own events (Codex) has them become ModelSteps right as they arrive (modelStepFrom).
// This file tails the files, reads them soon after each hook event, and pushes what they add to the open pages.
'use strict';
/**
 * @import { Session, SessionEvent } from './session-types'
 * @import { AgentServerHooks, SessionFileReader } from '../../agents/kit/agent-types'
 */
const { FileTail } = require('../../building-blocks/file-tail');
const { record } = require('../../building-blocks/json-guards');
const { sessions, ingest, sessionSummary } = require('./sessions');
const { isBroadcasting } = require('../../building-blocks/live-updates');
const { broadcast } = require('../web/live-messages');
const { noteContextThresholds } = require('./tracking/context-thresholds');
const { agentServer, allAgentServers } = require('../../agents/registry');

const REMEMBERED_STEPS_MAX = 2000;    // recent ModelSteps kept by message id
const READ_DELAY_MS = 700;            // a burst of hook events triggers one read
const WAITING_READ_MS = 1500;         // while a session waits on you: no hook may come, so the file is read again
const WAITING_READ_IDLE_MAX_MS = 30 * 60000; // ...until neither a hook nor the file has shown anything for this long

/** @typedef {InstanceType<typeof FileTail>} Tail */
/** @type {Map<string, Tail>} */
const sessionFileTails = new Map();   // file → FileTail
/** @type {Map<string, Set<string>>} */
const seenMessageIds = new Map();     // session id → Set(message id)
/** @type {Map<string, SessionEvent>} */
const stepByMessageId = new Map();    // message id → its ModelStep event, so later lines can add to it
/** @type {Map<string, NodeJS.Timeout>} */
const scheduledReads = new Map();     // session id → timer
/** @type {Map<string, number>} */
const fileWrittenAt = new Map();      // session id → the newest line's timestamp read from its files (ms)

// the agent's hooks for its session files; null when it has none, or the session names no file
/** @type {(session: Session) => (AgentServerHooks & Required<Pick<AgentServerHooks, 'sessionFiles' | 'readSessionFileRow'>>) | null} */
const sessionFileHooks = session => {
  const hooks = agentServer(session.agent);
  const { sessionFiles, readSessionFileRow } = hooks || {};
  return hooks && session.transcript_path && sessionFiles && readSessionFileRow ? { ...hooks, sessionFiles, readSessionFileRow } : null;
};

// takes an event into its session and, unless it came from a session file itself, reads the files soon after.
// An agent that reports its model requests (Codex) has one become a ModelStep right here instead.
/** @type {(event: SessionEvent) => Session} */
function ingestEvent(event) {
  const own = agentServer(event.agent);
  own?.noteEvent?.(event);
  if (event.event === 'SubagentStart' && !event.synthetic && isBroadcasting()) readBeforeSubagentStart(event);
  const isOwnStep = !!own?.modelStepFrom?.(event);
  const session = ingest(event);
  if (isOwnStep) {
    own?.addStepUsage?.(session, event);
    if (!event.data.subagent && event.data.tokens?.context) noteContextThresholds(session, event);
    if (event.data.msg_id) rememberStep(event.data.msg_id, event);
  }
  if (!event.synthetic && sessionFileHooks(session)) scheduleTranscriptRead(session);
  return session;
}

// a subagent call refused at its prompt shows only in the session file, which is read late: for an agent that says so
// (Claude Code), a SubagentStart reads it first, so a refused call is out of the queue before the new subagent takes
// its description (subagent-list.js). (Live only: the start-up load reads every file once, after the log.)
/** @type {(event: SessionEvent) => void} */
function readBeforeSubagentStart(event) {
  const session = sessions.get(event.session_id);
  if (!session || !sessionFileHooks(session)?.readBeforeSubagentStart || !session.subagentDescriptionsWaiting.length) return;
  try { readTranscripts(session); } catch { /* ignore */ }
}

/** @type {(session: Session, delay?: number) => void} */
function scheduleTranscriptRead(session, delay = READ_DELAY_MS) {
  if (scheduledReads.has(session.id)) return;
  scheduledReads.set(session.id, setTimeout(() => {
    scheduledReads.delete(session.id);
    try { readTranscripts(session); } catch { /* ignore */ }
  }, delay));
}

function cancelScheduledReads() {
  for (const timer of scheduledReads.values()) clearTimeout(timer);
  scheduledReads.clear();
}

/** @type {(file: string) => Tail} */
function tailOf(file) {
  let tail = sessionFileTails.get(file);
  if (!tail) {
    tail = new FileTail(file);
    sessionFileTails.set(file, tail);
  }
  return tail;
}

/** @type {(sessionId: string) => Set<string>} */
function seenIdsOf(sessionId) {
  let seen = seenMessageIds.get(sessionId);
  if (!seen) {
    seen = new Set();
    seenMessageIds.set(sessionId, seen);
  }
  return seen;
}

/** @type {(messageId: string, step: SessionEvent) => void} */
function rememberStep(messageId, step) {
  stepByMessageId.set(messageId, step);
  if (stepByMessageId.size > REMEMBERED_STEPS_MAX) stepByMessageId.delete(/** @type {string} */ (stepByMessageId.keys().next().value));
}

// a later line of a response we already have: tool calls usually arrive here, so add them to its ModelStep and send
// that step again (same seq: the dashboard updates it in place)
/** @type {(messageId: string, toolCalls: { id: string | null, name: string }[], fresh: SessionEvent[]) => void} */
function addLateToolCalls(messageId, toolCalls, fresh) {
  const step = stepByMessageId.get(messageId);
  if (!step) return;
  const { tools, tool_ids: knownIds } = step.data;
  if (!tools || !knownIds) return;
  const newCalls = toolCalls.filter(call => !knownIds.includes(call.id));
  if (!newCalls.length) return;
  for (const call of newCalls) {
    tools.push(call.name);
    knownIds.push(call.id);
  }
  fresh.push(step);
}

/** @type {(events: SessionEvent[], fresh: SessionEvent[]) => void} */
function ingestAll(events, fresh) {
  for (const event of events) {
    ingestEvent(event);
    fresh.push(event);
  }
}

// what an agent's readSessionFileRow gets to work with: the message ids already read, the events to push, and ways
// to take events in and find or update an earlier step
/** @type {(session: Session, fresh: SessionEvent[]) => SessionFileReader} */
function readerFor(session, fresh) {
  return {
    seen: seenIdsOf(session.id),
    fresh,
    ingestEvent,
    ingestAll: events => ingestAll(/** @type {SessionEvent[]} */ (events), fresh), // (complete once ingested)
    rememberStep,
    // (the remembered steps are the newest of every session: at start-up other sessions' files, read first, can push
    // this one's out, so its own events are looked through then)
    stepOf: messageId => stepByMessageId.get(messageId)
      || session.events.findLast(event => event.event === 'ModelStep' && event.data?.msg_id === messageId),
    addLateToolCalls: (messageId, toolCalls) => addLateToolCalls(messageId, toolCalls, fresh),
  };
}

// (the line's own time, not the time it was read: a restart reads old files again, and they are no sign of life)
/** @type {(session: Session, row: unknown) => void} */
function noteFileTime(session, row) {
  const writtenAt = Date.parse(String(record(row).timestamp));
  if (writtenAt > (fileWrittenAt.get(session.id) || 0)) fileWrittenAt.set(session.id, writtenAt);
}

// what a read can change in a session without making an event: its waits, the subagent calls waiting, the
// thinking level (Codex's is only in its rollout), and the name the agent gave it
/** @type {(session: Session) => string} */
const summaryShape = session => JSON.stringify([session.needsYou, session.busy, session.subagentDescriptionsWaiting.length, session.efforts.join(), session.agentTitle]);

/** @type {(session: Session) => void} */
function readTranscripts(session) {
  const hooks = sessionFileHooks(session);
  if (!hooks) return;
  /** @type {SessionEvent[]} */
  const fresh = []; // events to push to the open pages
  const read = readerFor(session, fresh);
  const before = summaryShape(session);
  for (const { file, isSubagent } of hooks.sessionFiles(session)) {
    for (const line of tailOf(file).readNewLines()) {
      if (!line) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      noteFileTime(session, row);
      hooks.readSessionFileRow(session, row, isSubagent, read);
    }
  }
  hooks.afterSessionFilesRead?.();
  // the name the agent gave the session, when it keeps that in a file apart from its session files
  hooks.readSessionName?.(session);
  for (const event of fresh) broadcast('event', event);
  // (a waiting session is read every 1.5s, mostly to find nothing: the pages hear only of a change)
  if (fresh.length || summaryShape(session) !== before) broadcast('session', sessionSummary(session));
  scheduleReread(session);
}

// a call refused at its prompt sends no hook, nor does the end of a compaction of Copilot CLI: the file is read again
// while the session waits on you or compacts, until it has gone quiet (a session closed while it waits sends nothing
// more, and must not be read forever)
/** @type {(session: Session) => void} */
function scheduleReread(session) {
  if (session.ended || !(session.needsYou.length || session.events.at(-1)?.event === 'PreCompact')) return;
  const lastSign = Math.max(Date.parse(session.last || '') || 0, fileWrittenAt.get(session.id) || 0);
  if (Date.now() - lastSign <= WAITING_READ_IDLE_MAX_MS) scheduleTranscriptRead(session, WAITING_READ_MS);
}

function resetTranscriptState() {
  seenMessageIds.clear();
  stepByMessageId.clear();
  sessionFileTails.clear();
  fileWrittenAt.clear();
  for (const hooks of allAgentServers()) hooks.reset?.();
}

/** @type {(sessionId: string, session?: Session) => void} */
function clearSessionState(sessionId, session) {
  const timer = scheduledReads.get(sessionId);
  if (timer) clearTimeout(timer);
  scheduledReads.delete(sessionId);
  seenMessageIds.delete(sessionId);
  for (const [id, step] of stepByMessageId) if (step.session_id === sessionId) stepByMessageId.delete(id);
  const hooks = session && sessionFileHooks(session);
  if (hooks) for (const { file } of hooks.sessionFiles(session)) sessionFileTails.delete(file);
  for (const each of allAgentServers()) each.clearSession?.(sessionId);
}

module.exports = {
  ingestEvent, scheduleTranscriptRead, cancelScheduledReads, readTranscripts, resetTranscriptState, clearSessionState,
};
