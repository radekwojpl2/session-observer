// What the server does for pi (and omp, agents/omp/server.js): its extension reports its own model steps (with tokens
// and the model's window), so they only need adding up. Its Context view reads the agent's own session file
// (context.js); the server reads it only for the name the agent gave the session (session-names.js).
'use strict';
/** @import { AgentServerHooks, Session } from '../kit/agent-types' */
const { isReportedStep, addReportedUsage } = require('../kit/reported-steps');
const { piSessionContext } = require('./context');
const { readPiSessionName } = require('./session-names');

module.exports = /** @satisfies {AgentServerHooks} */ ({
  modelStepFrom: isReportedStep, // already a ModelStep: nothing to rewrite
  addStepUsage: addReportedUsage,
  sessionContext: piSessionContext,
  // its session file, for the name it gives the session (each subagent of omp has a session and file of its own)
  /** @type {(session: Session) => { file: string, isSubagent: boolean }[]} */
  sessionFiles: session => (session.transcript_path ? [{ file: session.transcript_path, isSubagent: false }] : []),
  readSessionFileRow: readPiSessionName,
});
