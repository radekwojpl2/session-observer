'use strict';
// Session Observer dashboard — building blocks of a card: a header, labelled sections, text and code blocks, and a
// key → value table.
const CARD_TEXT_MAX = 6000;
/** @type {Set<string>} */
const NO_FIELDS_SKIPPED = new Set();
const FIELD_INLINE_MAX = 140; // longer text (or text with line breaks) in a field table goes into an output block

/** @type {(text: unknown, max: number, ellipsis: string) => unknown} */
const clipText = (text, max, ellipsis) => (String(text).length > max ? String(text).slice(0, max) + ellipsis : text);

/** @type {(group: string, title: string, ...parts: (string | null | undefined | false)[]) => string} */
const cardHeaderHtml = (group, title, ...parts) =>
  `<div class="hd"><b style="color:var(--s-${group})">${iconSvg(group)}${escapeHtml(title)}</b>${parts.filter(Boolean).map(part => `<span>${part}</span>`).join('')}</div>`;
/** @type {(label: string, html: string | null | undefined) => string} */
const cardSectionHtml = (label, html) => (html ? `<div><div class="k">${label}</div>${html}</div>` : '');
/** @type {(text: unknown, className?: string) => string} */
const cardTextHtml = (text, className = '') => (text ? `<div class="said ${className}">${escapeHtml(clipText(text, CARD_TEXT_MAX, '…'))}</div>` : '');
/** @type {(text: unknown, className?: string) => string} */
const cardCodeHtml = (text, className = '') => (text != null && text !== '' ? `<pre class="code ${className}">${escapeHtml(clipText(text, CARD_TEXT_MAX, '\n…'))}</pre>` : '');

/** @type {(value: unknown) => boolean} */
const isEmptyField = value => value == null || value === '' || (Array.isArray(value) && !value.length);

// key → value table; short scalars inline, long text / objects as code blocks
/** @type {(fields: object | null | undefined, skipped?: Set<string>) => string} */
function fieldTableHtml(fields, skipped = NO_FIELDS_SKIPPED) {
  const rows = Object.entries(fields || {}).filter(([key, value]) => !skipped.has(key) && !isEmptyField(value));
  if (!rows.length) return '';
  /** @type {(value: unknown) => string} */
  const valueHtml = value => {
    if (typeof value !== 'string') return `<pre class="code fj">${jsonHtml(value)}</pre>`;
    return value.length > FIELD_INLINE_MAX || value.includes('\n') ? outputBlockHtml(value) : escapeHtml(value);
  };
  return `<dl class="kv">${rows.map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${valueHtml(value)}</dd>`).join('')}</dl>`;
}

