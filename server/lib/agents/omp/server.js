// What the server does for omp: the same as for pi, whose extension and session file format it shares
// (agents/pi/server.js). Its Context view also nests each subagent's file under the task call that started it.
'use strict';

module.exports = require('../pi/server');
