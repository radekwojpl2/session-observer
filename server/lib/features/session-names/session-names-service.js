// Session names service: a short name from the model (features/model-connection) for each session its agent gave no
// name. When a turn of such a session ends, the session waits for a name; one request in the model's queue names every
// session that waits (as many as fit). A session keeps its name: it gets no new request. Open pages hear of each name.
// With the model off, nothing waits and no request goes out: the name is the start of the first prompt, as before.
'use strict';
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { parentOf } = require('../sessions/tracking/session-links');
const model = require('../model-connection/model-connection-service');
const repository = require('./session-names-repository');
const { namingMessages, namesFromAnswer, sessionsPerRequest, replyTokens } = require('./session-names-prompt');

const QUEUE_KEY = 'session-names';
const TURN_ENDS = new Set(['Stop', 'StopFailure']);
const waiting = new Set(); // the ids of the sessions that wait for a name

// A session the model names: one that started with a prompt, has no name yet, and is no subagent's (that one is named
// by the session that started it)
const needsName = session => !!session && !!session.title && !repository.nameOf(session.id) && !parentOf(session, sessions);

// the events just read from the log (live ones only: not those read at start): a turn that ended makes its session wait
function noteTurnEnds(events) {
  if (!model.isOn()) return;
  for (const event of events) {
    if (!TURN_ENDS.has(event.event) || event.data?.agent_id != null) continue;
    if (needsName(sessions.get(event.session_id))) waiting.add(event.session_id);
  }
  if (waiting.size && !model.isWaiting(QUEUE_KEY)) model.enqueue(QUEUE_KEY, nameWaitingSessions).catch(() => { /* the model's status says why */ });
}

// runs in the model's queue: names the sessions that wait, a request per batch. A request that fails leaves them
// unnamed, until another turn of theirs ends.
async function nameWaitingSessions() {
  while (waiting.size && model.isOn()) {
    const contextTokens = model.contextTokens();
    const ids = [...waiting].slice(0, sessionsPerRequest(contextTokens));
    for (const id of ids) waiting.delete(id);
    const batch = ids.map(id => sessions.get(id)).filter(needsName);
    if (!batch.length) continue;
    const answer = await model.ask(namingMessages(batch, contextTokens), { maxTokens: replyTokens(batch.length) });
    const names = namesFromAnswer(answer.text, batch.length);
    const named = batch.flatMap((session, index) => (names.has(index + 1) && sessions.has(session.id) ? [{ session, name: names.get(index + 1) }] : []));
    repository.saveNames(named.map(({ session, name }) => ({ id: session.id, name, model: model.modelId() })));
    for (const { session } of named) broadcast('session', sessionSummary(session));
  }
}

// a deleted session takes its name with it
function removeNameOf(sessionId) {
  waiting.delete(sessionId);
  repository.removeNameOf(sessionId);
}

function clearNames() {
  waiting.clear();
  repository.clearNames();
}

module.exports = { noteTurnEnds, removeNameOf, removeNamesOfKeys: repository.removeNamesOfKeys, clearNames };
