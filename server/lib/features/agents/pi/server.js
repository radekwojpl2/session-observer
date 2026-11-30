// What the server does for pi (and omp, agents/omp/server.js): its extension reports its own model steps (with tokens
// and the model's window), so they only need adding up. Its Context view reads the agent's own session file
// (context.js); the server reads nothing else of it.
'use strict';
const { isReportedStep, addReportedUsage } = require('../../sessions/reported-steps');
const { piSessionContext } = require('./context');

module.exports = {
  modelStepFrom: isReportedStep, // already a ModelStep: nothing to rewrite
  addStepUsage: addReportedUsage,
  sessionContext: piSessionContext,
};
