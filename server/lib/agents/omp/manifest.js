// omp (oh-my-pi, @oh-my-pi/pi-coding-agent): pi's fork, on Bun. It loads the same extension as pi
// (agents/pi/capture/extension.js, installed by scripts/setup-pi.js omp) and shares pi's translation, server hooks and
// Context view. Its task tool runs each subagent in a session of its own, nested under the session that ran it.
'use strict';
/** @import { AgentManifest } from '../kit/agent-types' */

module.exports = /** @satisfies {AgentManifest} */ ({
  id: 'omp',
  name: 'omp', // product names: the same in every language
  shortName: 'omp',
  color: { light: '#8a5a00', dark: '#f0c060' },
  command: 'omp', // the command word that starts it, to link sessions it starts from a shell call
  capture: 'in-process plugin',
  runtime: 'bun', // the extension runs in omp's own process, so the dashboard server is started with node
  // none of its own: the extension sets OBSERVER_PARENT_AGENT / OBSERVER_PARENT_SESSION, which the recorder reads
  parentEnv: null,
  reportsContextWindow: true, // each step carries the model's window
  statusLineContext: false,
  autocompactBuffer: false,
  contextNoteKey: 'harnessContextNote', // its session file's format is its own and can change
  noSystemNoteKey: 'harnessNoSystem', // its main session's file keeps only a digest of the system prompt
  instructionsInSystemPrompt: true, // AGENTS.md and the like sit inside the system prompt: no "none loaded" note
  limitsNoteKey: 'headers',
});
