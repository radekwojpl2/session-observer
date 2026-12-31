// What the server does for Claude Code beyond its hook events: it reads the transcript the hooks point at (and its
// subagents' transcripts) for model steps, texts, interrupts and tool results (transcript-events.js), and builds the
// Context view from it (context.js). The generic code calls these hooks (agents/registry.js, agentServer).
'use strict';
/** @import { AgentServerHooks, SessionEventData } from '../kit/agent-types' */
const { readSessionFileRow, sessionFiles } = require('./transcript-events');
const { claudeSessionContext } = require('./context');
const { isFilterSetUp } = require('./status-line');

// what Claude Code sends itself as a prompt: a background task's end, or an agent's message
const OWN_PROMPT = /^\s*<(?:task-notification|agent-message)[\s>]/;

module.exports = /** @satisfies {AgentServerHooks} */ ({
  isOwnPrompt: prompt => OWN_PROMPT.test(prompt),
  // the files to tail: the main transcript and each subagent's
  sessionFiles,
  // the events one line makes, ingested through the generic reader
  readSessionFileRow,
  // a subagent call refused at its prompt shows only in the transcript: read it before a SubagentStart takes the
  // next call's description (subagent-list.js)
  readBeforeSubagentStart: true,
  sessionContext: claudeSessionContext,
  // the session's folder for temporary files, which each hook event names
  /** @type {(data: SessionEventData) => unknown} */
  scratchpadOf: data => data.scratchpad_dir,
  // the percentages come only through its status line
  limitsSetup: () => (isFilterSetUp() ? null : 'npx session-observer@latest statusline'),
});
