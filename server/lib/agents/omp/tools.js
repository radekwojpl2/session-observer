// omp's tools: pi's, and its own: task starts subagents (each a session of its own) and wait waits for them, ask asks
// you, todo keeps its task list, ast_edit edits files by their syntax tree.
'use strict';
/** @import { AgentTools } from '../kit/agent-types' */
const pi = require('../pi/tools');

module.exports = /** @satisfies {AgentTools} */ ({
  groups: {
    files: [...pi.groups.files, 'glob', 'ast_edit'],
    shell: pi.groups.shell,
  },
  roles: {
    ...pi.roles,
    subagentCall: ['task'],
    subagent: ['task', 'wait'],
    question: ['ask'],
    task: ['todo'],
    edit: [...pi.roles.edit, 'ast_edit'],
  },
  pathFields: [...pi.pathFields, 'paths'], // ast_edit's: a list of files, folders and patterns
  shellOutputFields: pi.shellOutputFields,
});
