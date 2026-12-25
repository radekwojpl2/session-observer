// Observed context: a session's context use measured against the window its status line reported
// (observed-context-repository.js keeps those), when that report is for the model the session runs now.
'use strict';
/** @import { ContextUse, Session } from '../session-types' */
const { agentById } = require('../../../agents/registry');
const { observedContextReader } = require('../observed-context-repository');

// takes each session's reported window in; returns the sessions whose report changed
/** @type {(sessions: Iterable<Session>) => Session[]} */
function refreshObservedContexts(sessions) {
  const readSample = observedContextReader();
  /** @type {Session[]} */
  const changed = [];
  for (const session of sessions) {
    if (!agentById(session.agent)?.statusLineContext) continue; // (scripts/claude-statusline.js writes them)
    const sample = readSample(session.id);
    const prior = session.observedContext;
    if (sample?.model === prior?.model && sample?.window === prior?.window) continue;
    session.observedContext = sample;
    changed.push(session);
  }
  return changed;
}

// the session's context use, with its window (and share of it) from the status line's report when that is for its model
/** @type {(session: Session) => ContextUse | null} */
function contextUsage(session) {
  const { context, observedContext } = session;
  if (!context || !observedContext || observedContext.model !== context.model) return context;
  const { window } = observedContext;
  return { ...context, window, pct: Math.min(1, context.tokens / window) };
}

module.exports = { refreshObservedContexts, contextUsage };
