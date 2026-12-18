// Explanations service: explains one part of a session with the model (features/model), only when the person asks
// (Explain in Details and Chat). Nothing is kept on disk: the answer streams to the page that asked, which keeps it in
// its tab. The request goes before the summaries that wait, as someone waits for it.
'use strict';
const { sessions } = require('../sessions/sessions');
const model = require('../model/model-service');
const prompt = require('./explanations-prompt');
const { LANGUAGE_NAMES } = require('../summaries/summaries-prompt');

let requests = 0; // each explanation is a request of its own in the queue

// a request ended by the person before its turn came
const stopped = () => Object.assign(new Error('stopped'), { kind: 'stopped' });

// The page's request → { error, status } or { model, cut, answer(onText) }: answer waits for its turn in the model's
// queue, then streams; it resolves with { text }. signal ends it, waiting or streaming. ask: { kind, seq, text, language }.
function startExplanation(sessionId, ask, signal) {
  if (!model.isOn()) return { error: 'the model is off: pick one in Settings → Model', status: 409 };
  const session = sessions.get(sessionId);
  if (!session) return { error: 'unknown session', status: 404 };
  const language = Object.hasOwn(LANGUAGE_NAMES, ask?.language) ? ask.language : model.language();
  const built = prompt.explainMessages(session, ask, { contextTokens: model.contextTokens(), language });
  if (built.error) return built;
  const run = onText => (signal.aborted ? Promise.reject(stopped()) : model.askStreamed(built.messages, { maxTokens: prompt.replyTokens(), signal, onText }));
  return {
    model: model.modelId(),
    cut: built.cut,
    answer: onText => model.enqueue(`explain ${++requests}`, () => run(onText), { first: true }),
  };
}

module.exports = { startExplanation };
