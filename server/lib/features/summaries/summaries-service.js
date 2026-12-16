// Summaries service: what each session does, from the model (features/model): one line for Home's Running section,
// and a short summary (goal, done, open) for its Overview. When a turn of a session ends, the session waits in the
// model's queue (one request at a time); the request reads the session as it is when its turn comes, so turns that end
// while it waits make one request. A session whose turns did not change since its summary gets no new request: opening
// the Overview or restarting the server sends none. Open pages hear of each summary. With the model off, nothing waits
// and no request goes out.
'use strict';
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { parentOf } = require('../sessions/tracking/session-links');
const model = require('../model/model-service');
const repository = require('./summaries-repository');
const { summaryMessages, summaryFromAnswer, replyTokens } = require('./summaries-prompt');

const TURN_ENDS = new Set(['Stop', 'StopFailure', 'Interrupt']);
const queueKey = sessionId => 'summary ' + sessionId;

// A session the model sums up: one with a finished turn and no summary of its latest turn, and no subagent's (the
// session that started it says what it does)
function needsSummary(session) {
  if (!session || !session.turns || parentOf(session, sessions)) return false;
  return repository.summaryOf(session.id)?.turn !== session.turns;
}

function queueSummary(sessionId) {
  if (model.isWaiting(queueKey(sessionId))) return;
  model.enqueue(queueKey(sessionId), () => summarize(sessionId)).catch(() => { /* the model's status says why */ });
}

// the events just read from the log (live ones only: not those read at start): a turn that ended makes its session wait
function noteTurnEnds(events) {
  if (!model.isOn()) return;
  for (const event of events) {
    if (!TURN_ENDS.has(event.event) || event.data?.agent_id != null) continue;
    if (needsSummary(sessions.get(event.session_id))) queueSummary(event.session_id);
  }
}

// runs in the model's queue: sums up the session as it is now. A request that fails keeps the last summary, until
// another turn of the session ends.
async function summarize(sessionId) {
  const session = sessions.get(sessionId);
  if (!model.isOn() || !needsSummary(session)) return;
  const turn = session.turns;
  const messages = summaryMessages(session, { contextTokens: model.contextTokens(), language: model.language() });
  if (!messages) return;
  const answer = await model.ask(messages, { maxTokens: replyTokens() });
  const summary = summaryFromAnswer(answer.text);
  if (!summary || !sessions.has(sessionId)) return; // no NOW line, or the session was deleted meanwhile
  repository.saveSummary(sessionId, { turn, ...summary, model: model.modelId(), language: model.language() });
  broadcast('session', sessionSummary(session));
}

// The model was turned on, or now runs elsewhere: the sessions that still run get a summary now, not at their next turn
model.onSettingsChange((settings, before) => {
  const connection = ['provider', 'url', 'model'];
  if (!model.isOn() || connection.every(field => settings[field] === before[field])) return;
  for (const session of sessions.values()) if (!session.ended && needsSummary(session)) queueSummary(session.id);
});

// a deleted session takes its summary with it
const removeSummaryOf = sessionId => repository.removeSummaryOf(sessionId);

module.exports = { noteTurnEnds, removeSummaryOf, removeSummariesOfKeys: repository.removeSummariesOfKeys, clearSummaries: repository.clearSummaries };
