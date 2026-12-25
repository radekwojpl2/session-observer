'use strict';
// Session Observer dashboard — Explain, as drawn: the button on an error (shown on hover, and only while a
// model is on) and the answer below it. The answer is the model's text, shown as text: what it read in a session never
// runs as HTML.

// only while a model is on, and on the server's machine: from another one the server takes no such request
const canExplain = () => isModelOn() && !isRemoteDashboard();

/**
 * @param {string} sessionId
 * @param {number} seq
 */
const explainButtonHtml = (sessionId, seq) => (canExplain()
  ? `<button type="button" class="xpl-btn" data-explain="${seq}" data-xsession="${escapeHtml(sessionId)}" title="${escapeHtml(TEXT.explain.title)}">✦ ${escapeHtml(TEXT.explain.button)}</button>`
  : '');

const EXPLAIN_BULLET = /^\s*(?:[-*•‣·]|\d+[.)])\s+/;
const EXPLAIN_LABEL = /^(?<label>[^:：]{1,28}[:：])\s+(?<rest>.+)$/; // "Why: …": the label in bold

// a line of the answer as HTML: its text, its label (before the colon) in bold
/** @param {string} line */
function answerLineHtml(line) {
  const text = line.replace(/\*\*/g, ''), parts = EXPLAIN_LABEL.exec(text)?.groups;
  return parts ? `<b>${escapeHtml(parts.label)}</b> ${escapeHtml(parts.rest)}` : escapeHtml(text);
}

// the answer as the model writes it: bullets ("- Why: …") as a list, any other line as a paragraph
/** @param {string} text */
function answerBlocks(text) {
  /** @type {({ kind: 'p', html: string } | { kind: 'ul', items: string[] })[]} */
  const blocks = [];
  for (const line of String(text).split('\n').map(part => part.trim()).filter(Boolean)) {
    if (!EXPLAIN_BULLET.test(line)) { blocks.push({ kind: 'p', html: answerLineHtml(line) }); continue; }
    if (blocks.at(-1)?.kind !== 'ul') blocks.push({ kind: 'ul', items: [] });
    /** @type {{ items: string[] }} */ (blocks.at(-1)).items.push(answerLineHtml(line.replace(EXPLAIN_BULLET, '')));
  }
  return blocks;
}

/** @param {Explanation} entry */
function explanationTextHtml(entry) {
  if (entry.state === 'wait') return `<p class="muted">${escapeHtml(TEXT.explain.waiting)}</p>`;
  const blocks = answerBlocks(entry.answer);
  const live = entry.state === 'stream', caret = '<span class="xpl-caret" aria-hidden="true"></span>';
  return blocks.map((block, index) => {
    const end = live && index === blocks.length - 1 ? caret : '';
    if (block.kind === 'p') return `<p>${block.html}${end}</p>`;
    return `<ul>${block.items.map((item, at) => `<li>${item}${at === block.items.length - 1 ? end : ''}</li>`).join('')}</ul>`;
  }).join('');
}

/** @param {Explanation} entry */
function explanationNotesHtml(entry) {
  const notes = [];
  if (entry.cut) notes.push(TEXT.explain.cut);
  if (entry.state === 'stopped') notes.push(TEXT.explain.stopped);
  if (entry.state === 'failed') notes.push(TEXT.explain.failed(entry.error));
  return notes.map(note => `<p class="xpl-note${entry.state === 'failed' ? ' err' : ''}">${escapeHtml(note)}</p>`).join('');
}

/** @param {Explanation} entry */
function explanationHtml(entry) {
  const live = entry.state === 'wait' || entry.state === 'stream';
  const key = escapeHtml(entry.key);
  const action = live
    ? `<button type="button" class="xpl-act" data-xpl-stop="${key}">${escapeHtml(TEXT.explain.stop)}</button>`
    : (entry.state === 'stopped' || entry.state === 'failed' ? `<button type="button" class="xpl-act" data-xpl-again="${key}">${escapeHtml(TEXT.explain.again)}</button>` : '')
      + `<button type="button" class="xpl-act xpl-x" data-xpl-hide="${key}" title="${escapeHtml(TEXT.explain.hide)}" aria-label="${escapeHtml(TEXT.explain.hide)}">✕</button>`;
  return `<div class="xpl ${entry.state}" data-xpl="${key}" aria-live="polite"><div class="xpl-head"><b>✦ ${escapeHtml(TEXT.explain.heading)}</b>${entry.model ? `<span>${escapeHtml(entry.model)}</span>` : ''}<span class="grow"></span>${action}</div><div class="xpl-text">${explanationTextHtml(entry)}</div>${explanationNotesHtml(entry)}</div>`;
}

// the answer shown below an error
/**
 * @param {string} sessionId
 * @param {number} seq
 */
function explanationAtHtml(sessionId, seq) {
  const entry = explanations.get(explanationKey(sessionId, seq));
  return entry?.shown ? explanationHtml(entry) : '';
}

// What changed is drawn again: the whole of Details and the view, after a change of state. A new part of a text is
// written into the answer where it shows, which is cheaper.
function explanationsChanged() {
  scheduleRender('detail');
  viewNeedsDrawing = true;
}

/** @param {Explanation} entry */
function explanationTextChanged(entry) {
  for (const box of document.querySelectorAll('[data-xpl]')) {
    if (box.dataset.xpl !== entry.key) continue;
    const text = box.querySelector('.xpl-text');
    if (text) text.innerHTML = explanationTextHtml(entry);
  }
  viewNeedsDrawing = true;
}
