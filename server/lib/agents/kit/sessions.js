// What an agent's server hooks may read or change of the server's sessions (features/sessions/), while they read the
// agent's own files. Agents use these, never the session modules themselves, so what they depend on is listed here.
// Each one loads its module when first called: the session modules use the agents registry, which loads the agents.
'use strict';
/** @import { Session } from './agent-types' */

const sessionsModule = () => require('../../features/sessions/sessions');

module.exports = {
  // another session the server holds (a subagent's), or undefined
  /** @type {(id: string) => Session | undefined} */
  sessionById: id => sessionsModule().sessions.get(id),
  // the name the agent gave a session, from its own files (a transcript, a session index, a session file); the
  // dashboard shows it before the first prompt. Returns whether the name changed.
  /** @type {typeof import('../../features/sessions/sessions').setAgentTitle} */
  setAgentTitle: (session, title) => sessionsModule().setAgentTitle(session, title),
  // the thinking level a turn and its steps ran at, and the session's default (Codex's rollout)
  /** @type {typeof import('../../features/sessions/tracking/effort').noteEffort} */
  noteEffort: (...args) => require('../../features/sessions/tracking/effort').noteEffort(...args),
  /** @type {typeof import('../../features/sessions/tracking/effort').noteDefaultEffort} */
  noteDefaultEffort: (...args) => require('../../features/sessions/tracking/effort').noteDefaultEffort(...args),
  // a wait on you that the agent's file shows is over (a call refused at its prompt, an interrupt)
  /** @type {typeof import('../../features/sessions/tracking/needs-you').endWaitsFromTranscript} */
  endWaitsFromTranscript: (...args) => require('../../features/sessions/tracking/needs-you').endWaitsFromTranscript(...args),
  // a subagent call the agent's file shows was refused: it starts no subagent
  /** @type {typeof import('../../features/sessions/tracking/subagent-list').dropSubagentCall} */
  dropSubagentCall: (...args) => require('../../features/sessions/tracking/subagent-list').dropSubagentCall(...args),
  // a model step's context use, for the context alerts
  /** @type {typeof import('../../features/sessions/tracking/context-thresholds').noteContextThresholds} */
  noteContextThresholds: (...args) => require('../../features/sessions/tracking/context-thresholds').noteContextThresholds(...args),
  // the context window an agent's status line reported (claude-statusline.js), for a session and model
  /** @type {typeof import('../../features/sessions/tracking/observed-context').contextUsage} */
  contextUsage: (...args) => require('../../features/sessions/tracking/observed-context').contextUsage(...args),
};
