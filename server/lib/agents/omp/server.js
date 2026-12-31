// What the server does for omp: the same as for pi, whose extension and session file format it shares
// (agents/pi/server.js). Its Context view also nests each subagent's file under the task call that started it.
// It can be asked for its limits, which pi cannot.
'use strict';
/** @import { AgentServerHooks } from '../kit/agent-types' */
const { ompLimitsReader } = require('./read-limits');

module.exports = /** @satisfies {AgentServerHooks} */ ({ ...require('../pi/server'), limitsReader: ompLimitsReader });
