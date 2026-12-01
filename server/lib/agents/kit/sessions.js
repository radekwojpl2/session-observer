// What an agent's server hooks may read or change of the server's sessions (features/sessions/), while they read the
// agent's own files. Agents use these, never the session modules themselves, so what they depend on is listed here.
// Each one loads its module when first called: the session modules use the agents registry, which loads the agents.
'use strict';

const sessionsModule = () => require('../../features/sessions/sessions');

module.exports = {
  // another session the server holds (a subagent's), or undefined
  sessionById: id => sessionsModule().sessions.get(id),
  // the thinking level a turn and its steps ran at, and the session's default (Codex's rollout)
  noteEffort: (...args) => sessionsModule().noteEffort(...args),
  noteDefaultEffort: (...args) => sessionsModule().noteDefaultEffort(...args),
  // a wait on you that the agent's file shows is over (a call refused at its prompt, an interrupt)
  endWaitsFromTranscript: (...args) => require('../../features/sessions/needs-you').endWaitsFromTranscript(...args),
  // a subagent call the agent's file shows was refused: it starts no subagent
  dropSubagentCall: (...args) => require('../../features/sessions/subagent-list').dropSubagentCall(...args),
  // a model step's context use, for the context alerts
  noteContextThresholds: (...args) => require('../../features/sessions/context-thresholds').noteContextThresholds(...args),
  // the context window an agent's status line reported (claude-statusline.js), for a session and model
  contextUsage: (...args) => require('../../features/sessions/observed-context').contextUsage(...args),
};
