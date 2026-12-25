// Model steps an agent reports itself (an in-process plugin's ModelStep events), instead of the server making them
// from a session file: each one's tokens are added to its session's totals and, for the main agent, its context
// window use. Agents whose server hooks take reported steps use these (agents/<agent>/server.js).
'use strict';
/** @import { Fields, Session, SessionEvent } from './agent-types' */
const { str } = require('../../building-blocks/json-guards');
const { CONTEXT_WINDOW } = require('../../building-blocks/config');

/** @type {(event: SessionEvent) => boolean} */
const isReportedStep = event => event.event === 'ModelStep' && !event.synthetic;
/** @type {(value: unknown) => number} */
const count = value => (Number.isFinite(Number(value)) ? Number(value) : 0);

// adds a step's tokens to the session's totals
/** @type {(session: Session, tokens: Fields, model: string | undefined) => void} */
function addTokenTotals(session, tokens, model) {
  const totals = session.usage;
  totals.input += count(tokens.input);
  totals.output += count(tokens.output);
  totals.cache_read += count(tokens.cache_read);
  totals.cache_write += count(tokens.cache_write);
  totals.turns++;
  if (model) totals.models[model] = (totals.models[model] || 0) + 1;
}

// `fallbackWindow`: the window when the step names none
/** @type {(session: Session, step: SessionEvent, fallbackWindow?: number) => void} */
function addReportedUsage(session, step, fallbackWindow = CONTEXT_WINDOW) {
  const { tokens, subagent } = step.data || {};
  if (!tokens) return;
  const model = str(step.data.model);
  addTokenTotals(session, tokens, model);
  const context = count(tokens.context);
  if (subagent || !context) return;
  const window = count(step.data.model_context_window) || fallbackWindow;
  session.context = { tokens: context, window, pct: Math.min(1, context / window), ts: step.ts, model: model || session.model };
}

module.exports = { isReportedStep, count, addTokenTotals, addReportedUsage };
