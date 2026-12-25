'use strict';
// Session Observer dashboard — Explain, its data: the model explains an error, only when asked
// (POST /api/sessions/<id>/explain): what went wrong in a failed tool call, or the error a turn ended with. The answer
// streams in: the text so far, each time there is more. Each answer stays in this tab, never on disk: Explain again on
// the same error shows it and sends nothing. Stop ends the request.
//   seq      the event that holds the error
//   state    'wait' (asked, no text yet) | 'stream' | 'done' | 'stopped' | 'failed'
/** @type {Map<string, Explanation>} */
const explanations = new Map(); // key → { key, sessionId, seq, state, answer, model, cut, error, shown, controller }

/**
 * @param {string} sessionId
 * @param {number} seq
 */
const explanationKey = (sessionId, seq) => `${sessionId} ${seq}`;

// Explain was clicked: the answer this tab has (shown again: no request), or a new request. A failed one asks again.
/**
 * @param {string} sessionId
 * @param {number} seq
 */
function explain(sessionId, seq) {
  const key = explanationKey(sessionId, seq), known = explanations.get(key);
  if (known && known.state !== 'failed') {
    known.shown = true;
    explanationsChanged();
    return;
  }
  /** @type {Explanation} */
  const entry = { key, sessionId, seq, state: 'wait', answer: '', model: '', cut: false, error: '', shown: true, controller: null };
  explanations.set(key, entry);
  explanationsChanged();
  void requestExplanation(entry);
}

// ask again: a stopped or failed answer is made anew
/** @param {string} key */
function explainAgain(key) {
  const entry = explanations.get(key);
  if (!entry || entry.controller) return;
  explanations.delete(key);
  explain(entry.sessionId, entry.seq);
}

/** @param {string} key */
const stopExplanation = key => explanations.get(key)?.controller?.abort();

/** @param {string} key */
function hideExplanation(key) {
  const entry = explanations.get(key);
  if (!entry) return;
  entry.controller?.abort();
  entry.shown = false;
  explanationsChanged();
}

// the server started again and numbers its events anew: an answer's seq now names another event
function forgetExplanations() {
  for (const entry of explanations.values()) entry.controller?.abort();
  explanations.clear();
}

// one line of the answer (NDJSON): { type: start | text | done | error }; a text is the answer so far
/**
 * @param {Explanation} entry
 * @param {ExplanationLine} line
 */
function takeExplanationLine(entry, line) {
  if (line.type === 'start') Object.assign(entry, { model: line.model, cut: line.cut });
  else if (line.type === 'text') { entry.answer = line.text; entry.state = 'stream'; explanationTextChanged(entry); }
  else if (line.type === 'done') entry.state = 'done';
  else Object.assign(entry, { state: 'failed', error: line.message || line.kind });
}

// whether the JSON of a line is one of the lines the server writes
/**
 * @param {unknown} line
 * @returns {line is ExplanationLine}
 */
function isExplanationLine(line) {
  if (!isRecord(line)) return false;
  if (line.type === 'start') return isString(line.model) && isBoolean(line.cut);
  if (line.type === 'text') return isString(line.text);
  if (line.type === 'error') return isString(line.message) && isString(line.kind);
  return line.type === 'done';
}

// a response's body, a line at a time: onLine(JSON) for each
/**
 * @param {Response} response
 * @param {(line: ExplanationLine) => void} onLine
 */
async function readExplanationLines(response, onLine) {
  const reader = /** @type {ReadableStream<Uint8Array<ArrayBuffer>>} */ (response.body).getReader(), decoder = new TextDecoder();
  let pending = '';
  /** @param {string} text */
  const take = text => {
    let line;
    try { line = JSON.parse(text); } catch { return; } // an empty line, or not one of ours
    if (isExplanationLine(line)) onLine(line);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split('\n');
    pending = /** @type {string} */ (lines.pop());
    lines.forEach(take);
  }
  take(pending + decoder.decode());
}

/** @param {Explanation} entry */
async function requestExplanation(entry) {
  const controller = entry.controller = new AbortController();
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(entry.sessionId)}/explain`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ seq: entry.seq, language: LANGUAGE }),
    });
    if (response.ok) await readExplanationLines(response, line => takeExplanationLine(entry, line));
    else Object.assign(entry, { state: 'failed', error: await failureOfResponse(response) });
    if (entry.state === 'wait' || entry.state === 'stream') entry.state = controller.signal.aborted ? 'stopped' : 'done';
  } catch (error) {
    if (controller.signal.aborted) entry.state = 'stopped';
    else Object.assign(entry, { state: 'failed', error: /** @type {Error} */ (error).message });
  }
  entry.controller = null;
  explanationsChanged();
}
