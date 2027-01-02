// Copilot CLI's tools: which part of the dashboard's map each belongs to, what role it plays, and where its input names
// a file. The names are from recorded sessions (Windows) and, for bash and its helpers, create, edit, grep, ask_user
// and update_todo, from its hooks reference. Which ones a session has depends on the system and the model.
'use strict';
/** @import { AgentTools } from '../kit/agent-types' */

const SHELLS = ['powershell', 'bash'];

module.exports = /** @satisfies {AgentTools} */ ({
  groups: {
    files: ['view', 'create', 'edit', 'str_replace_editor', 'apply_patch', 'glob', 'grep', 'rg'],
    shell: [...SHELLS, ...SHELLS.flatMap(shell => [`read_${shell}`, `stop_${shell}`, `list_${shell}`])],
  },
  roles: {
    command: SHELLS,
    subagentCall: ['task'],
    subagent: ['task'],
    question: ['ask_user'],
    asyncQuestion: [],
    task: ['update_todo'],
    patch: ['apply_patch'],
    read: ['view'],
    edit: ['create', 'edit', 'str_replace_editor', 'apply_patch'],
  },
  pathFields: ['path'],
  shellOutputFields: [], // (a shell tool's result is the text it printed: translate.js takes it out)
});
