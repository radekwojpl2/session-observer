// What the server does for Copilot CLI: its hooks send no model steps, so they come from its session file, which the
// hooks name as transcript_path (session-steps.js). Each step has its tokens, the model's window and its cost.
'use strict';
/** @import { AgentServerHooks, Session } from '../kit/agent-types' */
const { addReportedUsage } = require('../kit/reported-steps');
const { readCopilotRow } = require('./session-steps');

module.exports = /** @satisfies {AgentServerHooks} */ ({
  modelStepFrom: event => event.event === 'ModelStep', // made complete by session-steps.js: only its tokens need adding
  addStepUsage: addReportedUsage,
  /** @type {(session: Session) => { file: string, isSubagent: boolean }[]} */
  sessionFiles: session => (session.transcript_path ? [{ file: session.transcript_path, isSubagent: false }] : []),
  readSessionFileRow: readCopilotRow,
  sessionContext: session => ({ error: "GitHub Copilot's Context view is not available yet.", transcript: session.transcript_path || null, session: session.id }),
});
