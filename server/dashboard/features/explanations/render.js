'use strict';
// Session Observer dashboard — Explain, as drawn: the button (on a turn's heading, a step, an error; shown on hover, and
// only while a model is on) and the answer below what it explains. The answer is the model's text, shown as text: what
// it read in a session never runs as HTML.
const EXPLAIN_QUOTE_MAX = 160;

const explainButtonHtml = (kind, sessionId, seq, label = TEXT.explain.button) => (isModelOn() && sessionId && Number.isInteger(seq)
  ? `<button type="button" class="xpl-btn" data-explain="${kind}" data-xsession="${escapeHtml(sessionId)}" data-xseq="${seq}" title="${escapeHtml(TEXT.explain.title)}">✦ ${escapeHtml(label)}</button>`
  : '');

// the answer's text as paragraphs (a blank line, or a new line, starts one)
const answerParagraphsHtml = text => String(text).split(/\n\s*\n|\n/).map(part => part.trim()).filter(Boolean).map(part => `<p>${escapeHtml(part)}</p>`);

function explanationTextHtml(entry) {
  const paragraphs = answerParagraphsHtml(entry.answer);
  const live = entry.state === 'wait' || entry.state === 'stream';
  if (entry.state === 'wait') return `<p class="muted">${escapeHtml(TEXT.explain.waiting)}</p>`;
  if (live && paragraphs.length) paragraphs[paragraphs.length - 1] = paragraphs[paragraphs.length - 1].replace(/<\/p>$/, '<span class="xpl-caret" aria-hidden="true"></span></p>');
  return paragraphs.join('');
}

function explanationNotesHtml(entry) {
  const notes = [];
  if (entry.cut) notes.push(TEXT.explain.cut);
  if (entry.state === 'stopped') notes.push(TEXT.explain.stopped);
  if (entry.state === 'failed') notes.push(TEXT.explain.failed(entry.error));
  return notes.map(note => `<p class="xpl-note${entry.state === 'failed' ? ' err' : ''}">${escapeHtml(note)}</p>`).join('');
}

function explanationHtml(entry) {
  const live = entry.state === 'wait' || entry.state === 'stream';
  const key = escapeHtml(entry.key);
  const action = live
    ? `<button type="button" class="xpl-act" data-xpl-stop="${key}">${escapeHtml(TEXT.explain.stop)}</button>`
    : (entry.state === 'stopped' || entry.state === 'failed' ? `<button type="button" class="xpl-act" data-xpl-again="${key}">${escapeHtml(TEXT.explain.again)}</button>` : '')
      + `<button type="button" class="xpl-act xpl-x" data-xpl-hide="${key}" title="${escapeHtml(TEXT.explain.hide)}" aria-label="${escapeHtml(TEXT.explain.hide)}">✕</button>`;
  const quote = entry.kind === 'text' ? `<p class="xpl-quote">${escapeHtml(shorten(entry.text, EXPLAIN_QUOTE_MAX))}</p>` : '';
  return `<div class="xpl ${entry.state}" data-xpl="${key}" aria-live="polite"><div class="xpl-head"><b>✦ ${escapeHtml(TEXT.explain.heading)}</b>${entry.model ? `<span>${escapeHtml(entry.model)}</span>` : ''}<span class="grow"></span>${action}</div>${quote}<div class="xpl-text">${explanationTextHtml(entry)}</div>${explanationNotesHtml(entry)}</div>`;
}

// the answers shown below an event: a step's, and those of texts selected in it
const explanationsAtHtml = (sessionId, seq) => explanationsAt(sessionId, seq).map(explanationHtml).join('');

// the answer about a turn, below its heading
function turnExplanationHtml(turn) {
  const entry = turn && turnExplanationOf(turn.sessionId, turn.events.map(event => event.seq));
  return entry ? explanationHtml(entry) : '';
}

const turnExplainButtonHtml = turn => (turn?.events.length ? explainButtonHtml('turn', turn.sessionId, turn.events[0].seq, TEXT.explain.turn) : '');

// the selection bar: Explain and Copy, above the text selected
const explainBarHtml = () => `<button type="button" class="xpl-btn" data-xpl-selection="explain">✦ ${escapeHtml(TEXT.explain.button)}</button><button type="button" class="xpl-copy" data-xpl-selection="copy">${escapeHtml(TEXT.explain.copy)}</button>`;

// What changed is drawn again: the whole of Details and the view, after a change of state. A new part of a text is
// written into the answer where it shows, which is cheaper.
function explanationsChanged() {
  scheduleRender('detail');
  viewNeedsDrawing = true;
}

function explanationTextChanged(entry) {
  for (const box of document.querySelectorAll('[data-xpl]')) {
    if (box.dataset.xpl !== entry.key) continue;
    const text = box.querySelector('.xpl-text');
    if (text) text.innerHTML = explanationTextHtml(entry);
  }
  viewNeedsDrawing = true;
}
