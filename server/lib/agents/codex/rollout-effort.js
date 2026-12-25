// The thinking level Codex runs at, which no Codex hook sends: each turn's turn_context row in its session file (the
// "rollout") has it, as `effort` or the collaboration mode's `reasoning_effort`. Neither: the model's default, which
// the file doesn't name. The session takes each level it runs at; each model step, its turn's, once the step's
// token_usage_record (whose response_id is the step's msg_id) is read, or as the step arrives when the row came first.
'use strict';
/** @import { Fields, Session, SessionEvent, SessionFileReader } from '../kit/agent-types' */
const { record, str } = require('../../building-blocks/json-guards');
const { noteEffort, noteDefaultEffort } = require('../kit/sessions');

/** @type {Map<string, string | null>} */
const turnEfforts = new Map(); // session id → the thinking level of its current turn (null: the model's default)
// Codex writes a response's token_usage_record about 200 ms before it sends that response's PostModelRequest hook, so
// a read can find the row before the step exists: its level waits here for the step
/** @type {Map<string, { sessionId: string, effort: string }>} */
const earlyEfforts = new Map(); // response id → { sessionId, effort }
const EARLY_EFFORTS_MAX = 500;

/** @type {(row: unknown) => Fields} */
const payloadOf = row => record(record(row).payload);

/** @type {(payload: Fields) => string | null} */
function effortOfTurn(payload) {
  const effort = payload.effort || record(record(payload.collaboration_mode).settings).reasoning_effort;
  return typeof effort === 'string' && effort ? effort : null;
}

// one row of the rollout. `read`: the generic reader's { stepOf, fresh }; a step given its level is sent again
/** @type {(session: Session, line: unknown, read: SessionFileReader) => void} */
function readCodexEffort(session, line, read) {
  const row = record(line), payload = payloadOf(row), ts = str(row.timestamp);
  if (row.type === 'turn_context') {
    const effort = effortOfTurn(payload);
    turnEfforts.set(session.id, effort);
    // a turn from before the logged part (begun before "Clear log", or before the days loaded): the level it ran at
    // when the log begins replaces the earlier ones, which must not come back. (Not skipped: a session's first
    // turn_context is written a few hundred ms before its first hook event.)
    if (session.started && ts && ts < session.started) {
      session.efforts.length = 0;
      session.effort = null;
    }
    // (a turn that names no level runs at the model's default)
    if (effort) noteEffort(session, effort);
    else noteDefaultEffort(session);
    return;
  }
  const responseId = str(payload.response_id);
  if (row.type !== 'token_usage_record' || !responseId) return;
  const effort = turnEfforts.get(session.id);
  if (!effort) return;
  const step = read.stepOf(responseId);
  if (!step) {
    earlyEfforts.set(responseId, { sessionId: session.id, effort });
    if (earlyEfforts.size > EARLY_EFFORTS_MAX) earlyEfforts.delete(earlyEfforts.keys().next().value ?? '');
    return;
  }
  if (giveEffort(step, effort)) read.fresh.push(step);
}

// a main-agent step without a level takes its turn's; true when it did
/** @type {(step: SessionEvent, effort: string) => boolean} */
function giveEffort(step, effort) {
  if (step.data.subagent || step.data.effort) return false;
  step.data.effort = effort;
  return true;
}

// a model step as it arrives, before it is taken in: the level its token_usage_record gave, if that was read first
/** @type {(step: SessionEvent) => void} */
function takeEarlyEffort(step) {
  const { msg_id: responseId } = step.data;
  const early = responseId && earlyEfforts.get(responseId);
  if (!responseId || !early || early.sessionId !== step.session_id) return;
  earlyEfforts.delete(responseId);
  giveEffort(step, early.effort);
}

function resetCodexEfforts() {
  turnEfforts.clear();
  earlyEfforts.clear();
}

/** @type {(sessionId: string) => void} */
function clearCodexSession(sessionId) {
  turnEfforts.delete(sessionId);
  for (const [responseId, early] of earlyEfforts) if (early.sessionId === sessionId) earlyEfforts.delete(responseId);
}

module.exports = { readCodexEffort, takeEarlyEffort, resetCodexEfforts, clearCodexSession };
