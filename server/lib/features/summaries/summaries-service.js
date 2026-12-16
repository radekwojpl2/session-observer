// Summaries service: what each session does, from the model (features/model): one line for Home's Running section,
// and a short summary (goal, done, open) for its Overview. When a turn of a session ends, the session waits in the
// model's queue (one request at a time); the request reads the session as it is when its turn comes, so turns that end
// while it waits make one request. While a turn runs, the summary is made again every SUMMARY_REFRESH_MS, if the agent
// did something since the last one (15 s by default), so Home follows a long turn as fast as the model keeps up. A session that did nothing since its summary gets no
// new request: opening the Overview or restarting the server sends none. Open pages hear of each summary. With the model
// off, nothing waits and no request goes out.
'use strict';
const { SUMMARY_REFRESH_MS } = require('../../building-blocks/config');
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { parentOf } = require('../sessions/tracking/session-links');
const model = require('../model/model-service');
const repository = require('./summaries-repository');
const { summaryMessages, summaryFromAnswer, replyTokens } = require('./summaries-prompt');

const TURN_ENDS = new Set(['Stop', 'StopFailure', 'Interrupt']);
const REFRESH_CHECK_MS = 1000; // how often busy sessions are looked at (cheap: no request unless one is due)
const queueKey = sessionId => 'summary ' + sessionId;

// A session the model sums up: one with a prompt, that did something its summary does not tell (a new turn, an event
// after the last one it read, or a turn that ended after a summary made while it ran), and no subagent's (the session
// that started it says what it does)
function needsSummary(session) {
  if (!session || !session.turns || parentOf(session, sessions)) return false;
  const summary = repository.summaryOf(session.id);
  if (!summary || summary.turn !== session.turns) return true;
  if (summary.midTurn && !session.busy) return true; // the turn it was made in has ended
  return !!session.last && (!summary.upTo || session.last > summary.upTo);
}

// a busy session whose summary is at least SUMMARY_REFRESH_MS old (counted from its prompt in a new turn)
function dueWhileBusy(session) {
  if (!SUMMARY_REFRESH_MS || !session.busy || session.ended || !needsSummary(session)) return false;
  const summary = repository.summaryOf(session.id);
  const since = [summary?.turn === session.turns ? summary.at : null, session.promptAt].filter(Boolean).sort().pop();
  return !!since && Date.now() - Date.parse(since) >= SUMMARY_REFRESH_MS;
}

// Queued once: a session whose summary is being made now is queued again, so the next one reads what came after
function queueSummary(sessionId) {
  if (model.isQueued(queueKey(sessionId))) return;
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

// every REFRESH_CHECK_MS (server.js): the busy sessions whose summary is due wait in the queue
function refreshBusySessions() {
  if (!model.isOn()) return;
  for (const session of sessions.values()) if (dueWhileBusy(session)) queueSummary(session.id);
}

// runs in the model's queue: sums up the session as it is now. A request that fails keeps the last summary, until
// another turn of the session ends.
async function summarize(sessionId) {
  const session = sessions.get(sessionId);
  if (!model.isOn() || !needsSummary(session)) return;
  const turn = session.turns, upTo = session.last, midTurn = !!session.busy;
  const messages = summaryMessages(session, { contextTokens: model.contextTokens(), language: model.language() });
  if (!messages) return;
  const answer = await model.ask(messages, { maxTokens: replyTokens() });
  const summary = summaryFromAnswer(answer.text);
  if (!summary || !sessions.has(sessionId)) return; // no NOW line, or the session was deleted meanwhile
  repository.saveSummary(sessionId, { turn, upTo, midTurn, ...summary, model: model.modelId(), language: model.language() });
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

module.exports = { REFRESH_CHECK_MS, refreshBusySessions, noteTurnEnds, removeSummaryOf, removeSummariesOfKeys: repository.removeSummariesOfKeys, clearSummaries: repository.clearSummaries };
