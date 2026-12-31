// What the server does differently for Codex. Its model steps come from its PostModelRequest hook events
// (model-steps.js), what the model wrote and the thinking level from its session file, the "rollout"
// (rollout-texts.js, rollout-effort.js), and its Context view from the same file (context.js). The generic code calls
// these hooks (agents/registry.js, agentServer).
'use strict';
/** @import { AgentServerHooks, Session, SessionEvent, SessionFileReader } from '../kit/agent-types' */
const { isCodexModelRequest, noteCodexEvent, toCodexModelStep, addCodexUsage, resetCodexSteps, clearCodexSession } = require('./model-steps');
const { codexRolloutTexts, resetCodexRolloutTexts, clearCodexSession: clearCodexRolloutSession } = require('./rollout-texts');
const { readCodexEffort, takeEarlyEffort, resetCodexEfforts, clearCodexSession: clearCodexEffortSession } = require('./rollout-effort');
const { codexSessionContext } = require('./context');
const { readCodexThreadName, resetCodexThreadNames } = require('./thread-names');
const { readCodexLimits, saveCodexLimits } = require('./limits');
const { codexLimitsReader } = require('./read-limits');

module.exports = /** @satisfies {AgentServerHooks} */ ({
  // every Codex event, before it is taken in: its tool calls wait for the model step that asked for them
  noteEvent: noteCodexEvent,
  // turns a model request into a ModelStep, in place; true when it did
  /** @param {SessionEvent} event */
  modelStepFrom(event) {
    if (!isCodexModelRequest(event)) return false;
    toCodexModelStep(event);
    takeEarlyEffort(event);
    return true;
  },
  // adds a step's tokens to its session's totals and context window use
  addStepUsage: addCodexUsage,
  // its session file only: Codex keeps each subagent in a session file of its own
  /** @type {(session: Session) => { file: string, isSubagent: boolean }[]} */
  sessionFiles: session => (session.transcript_path ? [{ file: session.transcript_path, isSubagent: false }] : []),
  // what one line of its session file adds: the thinking level of the turn and its steps, the usage limits, and what
  // the model wrote, linked to the step that wrote it
  /**
   * @param {Session} session
   * @param {unknown} row
   * @param {boolean} isSubagentFile
   * @param {SessionFileReader} read
   */
  readSessionFileRow(session, row, isSubagentFile, read) {
    readCodexEffort(session, row, read);
    readCodexLimits(row);
    read.ingestAll(codexRolloutTexts(session, row, read.stepOf));
  },
  // after each read of its session file: the name Codex gave the session, kept in its session index (thread-names.js),
  // and the limits the read found
  /** @param {Session} session */
  readSessionName(session) {
    saveCodexLimits();
    readCodexThreadName(session);
  },
  sessionContext: codexSessionContext,
  limitsReader: codexLimitsReader,
  reset() {
    resetCodexThreadNames();
    resetCodexSteps();
    resetCodexRolloutTexts();
    resetCodexEfforts();
  },
  /** @param {string} sessionId */
  clearSession(sessionId) {
    clearCodexSession(sessionId);
    clearCodexRolloutSession(sessionId);
    clearCodexEffortSession(sessionId);
  },
});
