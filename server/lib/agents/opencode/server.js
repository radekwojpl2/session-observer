// What the server does for OpenCode: its plugin reports its own model steps (with tokens and the model's window),
// so they only need adding up. Its Context view reads OpenCode's own database (context.js).
'use strict';
/** @import { AgentServerHooks } from '../kit/agent-types' */
const { isReportedStep, addReportedUsage } = require('../kit/reported-steps');
const { opencodeSessionContext, databasePathOf } = require('./context');
const { opencodeLimitsReader } = require('./read-limits');

module.exports = /** @satisfies {AgentServerHooks} */ ({
  modelStepFrom: isReportedStep, // already a ModelStep: nothing to rewrite
  addStepUsage: addReportedUsage,
  sessionContext: opencodeSessionContext,
  limitsReader: opencodeLimitsReader,
  ownSessionFile: databasePathOf, // where OpenCode keeps the session itself: its database, not a transcript
});
