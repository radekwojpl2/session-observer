// pi (@earendil-works/pi-coding-agent): it has no hook commands, so an extension runs inside pi (capture/extension.js,
// installed by scripts/setup-pi.js) and translates its events into contract events (translate.js). It reports its
// own model steps, with tokens and the model's window; the Context view reads pi's session file (context.js).
// omp (oh-my-pi), its fork, uses the same extension (agents/omp/).
'use strict';
/** @import { AgentManifest } from '../kit/agent-types' */

module.exports = /** @satisfies {AgentManifest} */ ({
  id: 'pi',
  name: 'pi', // product names: the same in every language
  shortName: 'pi',
  color: { light: '#0b6e99', dark: '#74c0fc' },
  command: 'pi', // the command word that starts it, to link sessions it starts from a shell call
  capture: 'in-process plugin',
  runtime: 'node',
  // none of its own: the extension sets OBSERVER_PARENT_AGENT / OBSERVER_PARENT_SESSION, which the recorder reads
  parentEnv: null,
  reportsContextWindow: true, // each step carries the model's window
  statusLineContext: false,
  autocompactBuffer: false,
  contextNoteKey: 'harnessContextNote', // its session file's format is its own and can change
  noSystemNoteKey: 'harnessNoSystem', // when the system prompt isn't in its file or the log
  instructionsInSystemPrompt: true, // AGENTS.md and the like sit inside the system prompt: no "none loaded" note
  limitsNoteKey: 'headers',
});
