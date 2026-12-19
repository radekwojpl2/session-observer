'use strict';
// Session Observer dashboard — Explain, its data: the model explains a turn, a step or its error, or a text the person
// selected, only when asked (POST /api/sessions/<id>/explain). The answer streams in: the text so far, each time there is more. Each answer stays
// in this tab, never on disk: Explain again on the same thing shows it and sends nothing. Stop ends the request.
//   kind     'turn' | 'step' | 'text'
//   seq      the event it is about: any event of the turn, the step's event, or the one the text was selected in
//   state    'wait' (asked, no text yet) | 'stream' | 'done' | 'stopped' | 'failed'
const explanations = new Map(); // key → { key, kind, sessionId, seq, text, state, answer, model, cut, error, shown, controller }
const EXPLAIN_SELECTION_MAX = 20000; // characters of a selection the server takes

const explanationKey = (kind, sessionId, seq, text = '') => `${kind} ${sessionId} ${seq}${kind === 'text' ? ' ' + text : ''}`;

// the answers shown at an event (a step's, and those of texts selected in it), oldest first
const explanationsAt = (sessionId, seq) => [...explanations.values()].filter(entry => entry.shown && entry.kind !== 'turn' && entry.sessionId === sessionId && entry.seq === seq);
// the answer about a whole turn, by any of its events' seqs
const turnExplanationOf = (sessionId, seqs) => [...explanations.values()].find(entry => entry.shown && entry.kind === 'turn' && entry.sessionId === sessionId && seqs.includes(entry.seq)) || null;

// Explain was clicked: the answer this tab has (shown again: no request), or a new request. A failed one asks again.
function explain(kind, sessionId, seq, text = '') {
  const clipped = kind === 'text' ? String(text).trim().slice(0, EXPLAIN_SELECTION_MAX) : '';
  const key = explanationKey(kind, sessionId, seq, clipped);
  const known = explanations.get(key);
  if (known && known.state !== 'failed') {
    known.shown = true;
    explanationsChanged();
    return known;
  }
  const entry = { key, kind, sessionId, seq, text: clipped, state: 'wait', answer: '', model: '', cut: false, error: '', shown: true, controller: null };
  explanations.set(key, entry);
  explanationsChanged();
  void requestExplanation(entry);
  return entry;
}

// ask again: a stopped or failed answer is made anew
function explainAgain(key) {
  const entry = explanations.get(key);
  if (!entry || entry.controller) return;
  explanations.delete(key);
  explain(entry.kind, entry.sessionId, entry.seq, entry.text);
}

const stopExplanation = key => explanations.get(key)?.controller?.abort();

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
function takeExplanationLine(entry, line) {
  if (line.type === 'start') Object.assign(entry, { model: String(line.model || ''), cut: !!line.cut });
  else if (line.type === 'text') { entry.answer = String(line.text ?? ''); entry.state = 'stream'; explanationTextChanged(entry); }
  else if (line.type === 'done') entry.state = 'done';
  else if (line.type === 'error') Object.assign(entry, { state: 'failed', error: String(line.message || line.kind || '') });
}

// a response's body, a line at a time: onLine(JSON) for each
async function readExplanationLines(response, onLine) {
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '';
  const take = text => { if (text.trim()) { try { onLine(JSON.parse(text)); } catch { /* not a line of ours */ } } };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop();
    lines.forEach(take);
  }
  take(pending + decoder.decode());
}

async function requestExplanation(entry) {
  const controller = entry.controller = new AbortController();
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(entry.sessionId)}/explain`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ kind: entry.kind, seq: entry.seq, text: entry.kind === 'text' ? entry.text : undefined, language: LANGUAGE }),
    });
    if (response.ok) await readExplanationLines(response, line => takeExplanationLine(entry, line));
    else Object.assign(entry, { state: 'failed', error: (await response.json().catch(() => ({}))).error || `HTTP ${response.status}` });
    if (entry.state === 'wait' || entry.state === 'stream') entry.state = controller.signal.aborted ? 'stopped' : 'done';
  } catch (error) {
    if (controller.signal.aborted) entry.state = 'stopped';
    else Object.assign(entry, { state: 'failed', error: error.message });
  }
  entry.controller = null;
  explanationsChanged();
}
