// The thinking level Codex runs at, which no Codex hook sends: each turn's turn_context row in its session file (the
// "rollout") has it, as `effort` or the collaboration mode's `reasoning_effort`. Neither: the model's default, which
// the file doesn't name. The session takes each level it runs at; each model step, its turn's, once the step's
// token_usage_record (whose response_id is the step's msg_id) is read.
'use strict';
const { noteEffort } = require('../../sessions/sessions');

const turnEfforts = new Map(); // session id → the thinking level of its current turn (null: the model's default)

const payloadOf = row => (row && typeof row.payload === 'object' && row.payload) || {};

function effortOfTurn(payload) {
  const effort = payload.effort || payload.collaboration_mode?.settings?.reasoning_effort;
  return typeof effort === 'string' && effort ? effort : null;
}

// one row of the rollout. `read`: the generic reader's { stepOf, fresh }; a step given its level is sent again
function readCodexEffort(session, row, read) {
  const payload = payloadOf(row);
  if (row?.type === 'turn_context') {
    const effort = effortOfTurn(payload);
    turnEfforts.set(session.id, effort);
    noteEffort(session, effort);
    return;
  }
  if (row?.type !== 'token_usage_record' || !payload.response_id) return;
  const effort = turnEfforts.get(session.id);
  const step = effort && read.stepOf(payload.response_id);
  if (!step || step.data.subagent || step.data.effort) return;
  step.data.effort = effort;
  read.fresh.push(step);
}

const resetCodexEfforts = () => turnEfforts.clear();
const clearCodexSession = sessionId => turnEfforts.delete(sessionId);

module.exports = { readCodexEffort, resetCodexEfforts, clearCodexSession };
