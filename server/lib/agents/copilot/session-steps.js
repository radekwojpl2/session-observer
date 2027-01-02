// The model steps of a Copilot CLI session, what the model wrote, and your answers to its permission questions, from its
// session file ($COPILOT_HOME/session-state/<session id>/events.jsonl). No hook sends these.
//   session.usage_record   one answer of the model: its tokens, model, thinking level and cost. It comes first
//   assistant.message      the answer itself, in one row or more: its text and its tool calls. apiCallId is the
//                          usage row's usageId
//   permission.completed   you allowed or refused a call: the session no longer waits for you
//   abort                  you stopped the turn, also by refusing a call: no agentStop hook comes then
// A subagent's rows are in the same file, with its agentId.
// The file is Copilot's own record, not a stable interface: rows this reader doesn't know are skipped.
'use strict';
/** @import { Fields, NewEvent, Session, SessionFileReader } from '../kit/agent-types' */
const { list, num, record, str } = require('../../building-blocks/json-guards');
const { endWaitsFromTranscript } = require('../kit/sessions');

const MODEL_TEXT_MAX = 2000; // characters kept of one text
const USD_PER_NANO_CREDIT = 0.01 / 1e9; // one AI credit is $0.01 (GitHub's docs on usage-based billing)

/** @type {(agentId: string | null) => { subagent: boolean, agent_id: string | null }} */
const whose = agentId => ({ subagent: agentId !== null, agent_id: agentId });

/** @type {(session: Session, usage: Fields, agentId: string | null, ts: string) => NewEvent} */
function modelStep(session, usage, agentId, ts) {
  const input = num(usage.inputTokens) || 0; // the whole prompt, what came from the cache included
  const cacheRead = num(usage.cacheReadTokens) || 0, cacheWrite = num(usage.cacheWriteTokens) || 0;
  const credits = num(record(usage.copilotUsage).totalNanoAiu);
  return {
    ts, event: 'ModelStep', session_id: session.id, agent: session.agent, synthetic: true,
    data: {
      tokens: { input: Math.max(0, input - cacheRead - cacheWrite), output: num(usage.outputTokens) || 0, cache_read: cacheRead, cache_write: cacheWrite, context: input },
      ...(credits === undefined ? {} : { cost: credits * USD_PER_NANO_CREDIT }),
      model: str(usage.model), effort: str(usage.reasoningEffort), stop_reason: str(usage.finishReason) || null,
      model_context_window: num(usage.maxPromptTokens),
      tools: [], tool_ids: [], msg_id: str(record(usage.accounting).usageId) || null, ...whose(agentId),
    },
  };
}

/** @type {(session: Session, message: Fields, agentId: string | null, ts: string) => NewEvent[]} */
function modelTexts(session, message, agentId, ts) {
  /** @type {['thinking' | 'text', string | undefined][]} */
  const parts = [['thinking', str(message.reasoningText)], ['text', str(message.content)]];
  return parts.flatMap(([kind, text]) => (text?.trim() ? [{
    ts, event: 'ModelText', session_id: session.id, agent: session.agent, synthetic: true,
    data: { kind, text: text.length > MODEL_TEXT_MAX ? text.slice(0, MODEL_TEXT_MAX) + '…' : text, msg_id: str(message.apiCallId) || null, ...whose(agentId) },
  }] : []));
}

// one row of the session file
/** @type {(session: Session, line: unknown, isSubagentFile: boolean, read: SessionFileReader) => void} */
function readCopilotRow(session, line, isSubagentFile, read) {
  const row = record(line), data = record(row.data), ts = str(row.timestamp), id = str(row.id);
  // only from the logged part of the session: after "Clear log" the earlier history must not come back
  if (!ts || !id || read.seen.has(id) || (session.started && ts < session.started)) return;
  const agentId = str(row.agentId) || null;
  if (row.type === 'session.usage_record') {
    read.seen.add(id);
    read.ingestAll([modelStep(session, record(data.usage), agentId, ts)]);
  } else if (row.type === 'assistant.message') {
    read.seen.add(id);
    const callId = str(data.apiCallId);
    const calls = list(data.toolRequests).map(record).map(call => ({ id: str(call.toolCallId) || null, name: str(call.name) || '?' }));
    if (callId && calls.length) read.addLateToolCalls(callId, calls);
    read.ingestAll(modelTexts(session, data, agentId, ts));
  } else if (row.type === 'permission.completed') {
    read.seen.add(id);
    endWaitsFromTranscript(session, { ts, toolUseId: str(data.toolCallId) || null, agentId });
  } else if (row.type === 'abort' && !agentId) {
    read.seen.add(id);
    read.ingestAll([{ ts, event: 'Interrupt', session_id: session.id, agent: session.agent, synthetic: true, data: {} }]);
  }
}

module.exports = { readCopilotRow };
