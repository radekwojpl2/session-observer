// pi's tools (lower case): which part of the dashboard's map each belongs to, what role it plays, and where its input
// names a file (path).
'use strict';
/** @import { AgentTools } from '../kit/agent-types' */

module.exports = /** @satisfies {AgentTools} */ ({
  groups: {
    files: ['read', 'write', 'edit', 'grep', 'find', 'ls'],
    shell: ['bash'],
  },
  roles: {
    command: ['bash'],
    subagentCall: [], // pi has no subagents (a session's parentSession is a /fork)
    subagent: [],
    question: [],
    asyncQuestion: [],
    task: [],
    patch: [],
    read: ['read'],
    edit: ['write', 'edit'],
  },
  pathFields: ['path'],
  shellOutputFields: [], // (a shell tool's result is the text it printed: translate.js takes it out)
});
