// OpenCode's tools (lower case): which part of the dashboard's map each belongs to, what role it plays, and where its
// input names a file (filePath).
'use strict';
/** @import { AgentTools } from '../kit/agent-types' */

module.exports = /** @satisfies {AgentTools} */ ({
  groups: {
    files: ['read', 'write', 'edit', 'glob', 'grep', 'list', 'patch', 'multiedit', 'apply_patch'],
    shell: ['bash'],
  },
  roles: {
    command: ['bash'],
    subagentCall: ['task'],
    subagent: ['task'],
    question: ['question'], // asks you, and waits for your answer
    asyncQuestion: [],
    task: ['todowrite', 'todoread'],
    patch: ['apply_patch'], // what its GPT models edit with, in place of edit and write (input.patchText)
    read: ['read'],
    edit: ['write', 'edit', 'patch', 'multiedit', 'apply_patch'],
  },
  pathFields: ['filePath'],
  shellOutputFields: [], // (a shell tool's result is the text it printed: translate.js takes it out)
});
