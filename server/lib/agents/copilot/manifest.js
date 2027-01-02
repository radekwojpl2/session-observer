// GitHub Copilot CLI: its events come from hook commands ($COPILOT_HOME/hooks/session-observer.json → scripts/hook.js
// --agent copilot), in its own shape (translate.js); model steps and texts come from its session file (session-steps.js).
'use strict';
/** @import { AgentManifest } from '../kit/agent-types' */

module.exports = /** @satisfies {AgentManifest} */ ({
  id: 'copilot',
  name: 'GitHub Copilot',
  shortName: 'Copilot',
  color: { light: '#5b5f97', dark: '#a9adf0' },
  command: 'copilot',
  capture: 'hook commands',
  runtime: 'node',
  parentEnv: { session: ['COPILOT_AGENT_SESSION_ID'] }, // set in the shell commands it runs
  // set in the hooks it runs, and not in its shell commands. It also runs the hooks of a repository's
  // .claude/settings.json: this tells them from Claude Code's own (scripts/hook.js)
  hookEnv: 'COPILOT_HOOK_DEPTH',
  reportsContextWindow: true, // its usage rows carry the most tokens a prompt can have
  statusLineContext: false,
  autocompactBuffer: false,
  contextNoteKey: 'harnessContextNote', // its session file's format is its own and can change
  limitsNoteKey: 'onRequest',
});
