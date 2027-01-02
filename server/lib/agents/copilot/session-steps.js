// What a Copilot CLI session's file ($COPILOT_HOME/session-state/<session id>/events.jsonl) has and no hook sends: the
// model's steps and texts, refused calls, the end of a compaction, failures, and changes of the model.
//   session.usage_record   one answer of the model: its tokens, model, thinking level and cost. It comes first
//   assistant.message      the answer itself, in one row or more: its text and its tool calls. apiCallId is the
//                          usage row's usageId
//   permission.completed   you allowed or refused a call: the session no longer waits for you
//   tool.execution_complete   a call's end: read only when a rule refused it, as that sends no hook
//   abort                  you stopped the turn, also by refusing a call: no agentStop hook comes then
//   session.compaction_complete   the context was compacted: its summary and sizes
//   session.error, subagent.failed   the turn, or a subagent, ended with an error
//   session.model_change   you chose another model
// A subagent's rows are in the same file, with its agentId.
// The file is Copilot's own record, not a stable interface: rows this reader doesn't know are skipped.
'use strict';
/** @import { Fields, NewEvent, Session, SessionFileReader } from '../kit/agent-types' */
const { list, num, record, str } = require('../../building-blocks/json-guards');
const { endWaitsFromTranscript } = require('../kit/sessions');
const { toolNameOf } = require('./calls');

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

// a call that was refused, by you or by a rule. Its name and input are those of its PreToolUse.
/** @type {(session: Session, callId: string, reason: string, agentId: string | null) => Fields} */
function refusedCall(session, callId, reason, agentId) {
  const call = session.events.findLast(event => event.event === 'PreToolUse' && event.data.tool_use_id === callId)?.data;
  return { tool_use_id: callId, tool_name: call?.tool_name ?? '?', tool_input: call?.tool_input ?? null, reason, agent_id: agentId, agent_type: call?.agent_type ?? null };
}

// the contract event a row stands for, when it is that simple
/** @type {(session: Session, type: unknown, data: Fields, agentId: string | null) => [event: string, data: Fields] | null} */
function eventOfRow(session, type, data, agentId) {
  const callId = str(data.toolCallId);
  switch (type) {
    case 'permission.completed': {
      const { kind, reason, feedback } = record(data.result);
      return callId && !String(kind).startsWith('approved') ? ['PermissionDenied', refusedCall(session, callId, str(feedback) ?? str(reason) ?? String(kind), agentId)] : null;
    }
    case 'tool.execution_complete': {
      const error = record(data.error);
      return callId && error.code === 'denied' ? ['PermissionDenied', refusedCall(session, callId, str(error.message) ?? 'denied', agentId)] : null;
    }
    case 'abort': return agentId ? null : ['Interrupt', {}];
    case 'session.error': return agentId ? null : ['StopFailure', { error: str(data.message) ?? null }]; // (a subagent's: subagent.failed)
    case 'subagent.failed': return agentId ? ['StopFailure', { error: str(data.error) ?? null, agent_id: agentId, agent_type: str(data.agentName) ?? null }] : null;
    case 'session.compaction_complete': return data.success !== true ? null : ['PostCompact', {
      trigger: str(data.trigger) ?? null, tokens_before: num(data.preCompactionTokens) ?? null, tokens_after: num(data.postCompactionTokens) ?? null,
      compact_summary: str(data.summaryContent) ?? null, ...(agentId ? { agent_id: agentId } : {}),
    }];
    case 'session.model_change': {
      const from = str(data.previousModel), to = str(data.newModel);
      return !agentId && from && to && from !== to ? ['PostModelSwitch', { from_model: from, to_model: to, source: str(data.source) ?? null }] : null;
    }
    default: return null;
  }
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
    const calls = list(data.toolRequests).map(record).map(call => ({ id: str(call.toolCallId) || null, name: toolNameOf(call.name, call) }));
    if (callId && calls.length) read.addLateToolCalls(callId, calls);
    read.ingestAll(modelTexts(session, data, agentId, ts));
  } else if (row.type === 'permission.completed') {
    endWaitsFromTranscript(session, { ts, toolUseId: str(data.toolCallId) || null, agentId });
  }
  const made = eventOfRow(session, row.type, data, agentId);
  if (!made) return;
  // (a refused call can have a row of both kinds)
  const key = made[0] === 'PermissionDenied' ? `refused:${made[1].tool_use_id}` : id;
  if (read.seen.has(key)) return;
  read.seen.add(key).add(id);
  read.ingestAll([{ ts, event: made[0], session_id: session.id, agent: session.agent, synthetic: true, data: made[1] }]);
}

module.exports = { readCopilotRow };
