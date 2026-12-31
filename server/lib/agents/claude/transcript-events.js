// What Claude Code's transcripts add to the hook events. Hooks don't see individual model calls, so each assistant API
// response in the transcript (and in the subagent transcripts beside it) becomes a synthetic "ModelStep" event, and
// every block of text or thinking it wrote a "ModelText". User lines end waits that no hook ends (a call refused at
// its prompt, an interrupt), and an interrupt of the main agent also ends its turn.
// The generic reader (features/sessions/transcript-reader.js) tails the files and calls readSessionFileRow per line.
'use strict';
/** @import { ContextUse, Fields, NewEvent, Session, SessionEvent, SessionFileReader } from '../kit/agent-types' */
const fs = require('fs');
const path = require('path');
const { isRecord, list, num, record, str } = require('../../building-blocks/json-guards');
const { CONTEXT_WINDOW } = require('../../building-blocks/config');
const { ONE_MILLION_WINDOW, contextTokensOf, hasOneMillionWindow } = require('../../building-blocks/token-usage');
const { endWaitsFromTranscript, dropSubagentCall, noteContextThresholds, setAgentTitle } = require('../kit/sessions');
const { noteReachedLimit } = require('./limits');

const MODEL_TEXT_MAX = 2000; // characters kept of one text / thinking block
const INTERRUPTED = '[Request interrupted by user'; // the line Claude Code writes when you interrupt or refuse a call

// the folder a transcript keeps its subagents' transcripts in: <transcript>/subagents/
/** @type {(transcriptPath: string) => string} */
const subagentDirOf = transcriptPath =>
  path.join(path.dirname(transcriptPath), path.basename(transcriptPath, '.jsonl'), 'subagents');

// the main transcript, and each subagent's
/** @type {(session: Session) => { file: string, isSubagent: boolean }[]} */
function sessionFiles(session) {
  const mainTranscript = session.transcript_path;
  if (!mainTranscript) return [];
  const files = [{ file: mainTranscript, isSubagent: false }];
  const subagentDir = subagentDirOf(mainTranscript);
  try {
    for (const name of fs.readdirSync(subagentDir)) {
      if (name.endsWith('.jsonl')) files.push({ file: path.join(subagentDir, name), isSubagent: true });
    }
  } catch { /* no subagents */ }
  return files;
}

/** @type {(message: Fields) => Fields[]} */
const contentBlocks = message => list(message.content).map(record);

// the tool calls in one transcript line of a response: name, and the tool_use id the hooks report as tool_use_id
/** @type {(message: Fields) => { name: string, id: string | null }[]} */
const toolCallsOf = message => contentBlocks(message)
  .filter(block => block.type === 'tool_use')
  .map(block => ({ name: str(block.name) ?? '', id: str(block.id) || null }));

/** @type {(row: Fields, isSubagentFile: boolean) => boolean} */
const isSubagentRow = (row, isSubagentFile) => isSubagentFile || !!row.isSidechain;
/** @type {(row: Fields) => string | undefined} */
const timeOf = row => str(row.timestamp);

// what the model wrote: one ModelText per finished text / thinking block (thinking is often stored empty)
/** @type {(session: Session, row: Fields, message: Fields, isSubagentFile: boolean) => NewEvent[]} */
function modelTextEvents(session, row, message, isSubagentFile) {
  /** @type {NewEvent[]} */
  const events = [];
  for (const block of contentBlocks(message)) {
    const raw = block.type === 'text' ? block.text : block.type === 'thinking' ? block.thinking : null;
    const text = raw ? String(raw).trim() : '';
    if (!text) continue;
    events.push({
      ts: timeOf(row) || new Date().toISOString(), event: 'ModelText', session_id: session.id, synthetic: true,
      data: {
        kind: block.type === 'thinking' ? 'thinking' : 'text',
        text: text.length > MODEL_TEXT_MAX ? text.slice(0, MODEL_TEXT_MAX) + '…' : text,
        msg_id: str(message.id) || null,
        subagent: isSubagentRow(row, isSubagentFile),
        agent_id: str(row.agentId) || null,
      },
    });
  }
  return events;
}

/** @type {(session: Session, row: Fields, message: Fields, usage: Fields, toolCalls: { name: string, id: string | null }[], isSubagentFile: boolean) => NewEvent} */
function modelStepEvent(session, row, message, usage, toolCalls, isSubagentFile) {
  return {
    ts: timeOf(row) || new Date().toISOString(),
    event: 'ModelStep',
    session_id: session.id,
    synthetic: true,
    data: {
      model: message.model, stop_reason: str(message.stop_reason) ?? null, subagent: isSubagentRow(row, isSubagentFile),
      agent_id: str(row.agentId) || null, msg_id: str(message.id) || null,
      tools: toolCalls.map(call => call.name), tool_ids: toolCalls.map(call => call.id),
      tokens: {
        input: num(usage.input_tokens) || 0, output: num(usage.output_tokens) || 0,
        cache_read: num(usage.cache_read_input_tokens) || 0, cache_write: num(usage.cache_creation_input_tokens) || 0,
        cache_write_1h: num(record(usage.cache_creation).ephemeral_1h_input_tokens) || 0, // Claude Code caches mostly for an hour, which costs more
        context: contextTokensOf(usage),
      },
    },
  };
}

/** @type {(session: Session, message: Fields, usage: Fields) => void} */
function addUsage(session, message, usage) {
  const totals = session.usage, model = str(message.model);
  totals.input += num(usage.input_tokens) || 0;
  totals.output += num(usage.output_tokens) || 0;
  totals.cache_read += num(usage.cache_read_input_tokens) || 0;
  totals.cache_write += num(usage.cache_creation_input_tokens) || 0;
  totals.turns++;
  if (model) totals.models[model] = (totals.models[model] || 0) + 1;
}

// how full the main agent's context window is after this response
/** @type {(session: Session, row: Fields, message: Fields, usage: Fields) => ContextUse} */
function contextWindowUse(session, row, message, usage) {
  const tokens = contextTokensOf(usage);
  const model = str(message.model) || session.model;
  const window = hasOneMillionWindow(model) || tokens > CONTEXT_WINDOW ? ONE_MILLION_WINDOW : CONTEXT_WINDOW;
  return { tokens, window, pct: Math.min(1, tokens / window), ts: timeOf(row), model };
}

// an interrupt of the main agent: you pressed Esc or refused a call at its prompt. No hook comes then (no Stop), so
// this event ends the turn instead.
/** @type {(session: Session, ts: string) => NewEvent} */
function interruptEvent(session, ts) {
  return { ts, event: 'Interrupt', session_id: session.id, synthetic: true, data: {} };
}

// a user line: tool results, and an interrupt. They end waits that no hook ends (needs-you.js), and an interrupt of
// the main agent also ends its turn.
/** @type {(session: Session, row: Fields, message: Fields, isSubagentFile: boolean, read: SessionFileReader) => void} */
function readUserRow(session, row, message, isSubagentFile, read) {
  // (a subagent's row in the main transcript, as older Claude Code wrote them, may have no agentId: still a subagent's)
  const subagent = isSubagentRow(row, isSubagentFile);
  const ts = timeOf(row);
  const where = { ts: ts || null, subagent, agentId: subagent ? str(row.agentId) || null : null };
  const isInterrupt = typeof message.content === 'string'
    ? message.content.startsWith(INTERRUPTED)
    : contentBlocks(message).some(block => block.type === 'text' && String(block.text || '').startsWith(INTERRUPTED));
  if (typeof message.content !== 'string') {
    for (const block of contentBlocks(message)) {
      const toolUseId = str(block.tool_use_id);
      if (block.type !== 'tool_result' || !toolUseId) continue;
      endWaitsFromTranscript(session, { ...where, toolUseId });
      // (a subagent call refused at its prompt started no subagent)
      if (block.is_error) dropSubagentCall(session, toolUseId);
    }
  }
  if (!isInterrupt) return;
  endWaitsFromTranscript(session, { ...where, interrupted: true });
  // (only from the logged part of the session, as with the model's steps)
  if (!subagent && ts && !(session.started && ts < session.started)) read.ingestAll([interruptEvent(session, ts)]);
}

// One API response spans several lines (one per content block): its first line becomes the ModelStep, and every
// non-empty text / thinking block, on whichever line it comes, also becomes a ModelText.
// `read`: the generic reader's { seen, ingestEvent, ingestAll, rememberStep, addLateToolCalls, fresh }
/** @type {(session: Session, line: unknown, isSubagentFile: boolean, read: SessionFileReader) => void} */
function readSessionFileRow(session, line, isSubagentFile, read) {
  const row = record(line);
  // the name Claude Code gave the session: it writes the line again on each new name, so the last one counts
  if (row.type === 'ai-title') {
    if (!isSubagentFile) setAgentTitle(session, row.aiTitle);
    return;
  }
  noteReachedLimit(row); // (a subagent's too, and from before the log: the limits are the account's)
  const message = record(row.message), { usage } = message;
  // (row.type: a transcript also holds copies of the requests sent, whose messages must not count again)
  if (message.role === 'user' && row.type === 'user') readUserRow(session, row, message, isSubagentFile, read);
  if (message.role !== 'assistant' || !isRecord(usage)) return;
  const messageId = str(message.id) || str(row.uuid), ts = timeOf(row);
  // only responses from the logged part of the session: after "Clear log" the log restarts at the next hook event,
  // and the transcript's earlier history must not come back without its prompts and tools
  if (session.started && ts && ts < session.started) {
    if (messageId) read.seen.add(messageId);
    return;
  }
  const texts = modelTextEvents(session, row, message, isSubagentFile);
  const toolCalls = toolCallsOf(message);
  if (messageId && read.seen.has(messageId)) {
    read.addLateToolCalls(messageId, toolCalls);
    read.ingestAll(texts);
    return;
  }
  if (messageId) read.seen.add(messageId);

  addUsage(session, message, usage);
  const isMainStep = !isSubagentRow(row, isSubagentFile);
  if (isMainStep) session.context = contextWindowUse(session, row, message, usage);
  const step = /** @type {SessionEvent} */ (modelStepEvent(session, row, message, usage, toolCalls, isSubagentFile)); // (complete once ingested)
  const sessionModel = session.model; // a subagent's step must not change the session's model
  read.ingestEvent(step);
  if (isMainStep) noteContextThresholds(session, step);
  if (messageId) read.rememberStep(messageId, step);
  if (isSubagentFile) session.model = sessionModel;
  read.fresh.push(step);
  read.ingestAll(texts);
}

module.exports = { readSessionFileRow, sessionFiles, subagentDirOf };
