'use strict';
// Session Observer dashboard — formatting: HTML escaping, shortening, numbers, times and durations in the chosen language.
/** @type {Record<string, string>} */
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** @type {(text: unknown) => string} */
const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, char => HTML_ESCAPES[char]);

// one line of at most maxLength characters: whitespace collapsed, the rest cut with "…"
/** @type {(text: unknown, maxLength?: number) => string} */
function shorten(text, maxLength = 160) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > maxLength ? line.slice(0, maxLength) + '…' : line;
}

// preview lengths (characters) used in more than one place
const TITLE_PREVIEW_MAX = 140;   // a session title, or a prompt standing in for one
const TOOLTIP_PREVIEW_MAX = 400; // the longer text a hover tooltip shows

// text without HTML / XML-like tags (prompts often carry <system-reminder> and the like), on one line. A plugin
// mention, which Codex writes as "[@Session Observer](plugin://…)", goes; any other markdown link keeps its label.
/** @type {(text: unknown) => string} */
const stripTags = text => String(text ?? '')
  .replace(/<\/?[a-z][\w-]*(?:\s[^>]*)?>/gi, ' ')
  .replace(/\[[^\]\n]*]\(plugin:\/\/[^)\s]*\)/g, ' ')
  .replace(/\[([^\]\n]*)]\([^)\s]*\)/g, '$1')
  .replace(/\s+/g, ' ').trim();
// the last part of a path ("src/app.ts" → "app.ts"), for both / and \ paths
/** @type {(filePath: string | null | undefined) => string} */
const baseName = filePath => String(filePath || '').split(/[\\/]/).filter(Boolean).pop() || filePath || '';
// hook enum values (user_settings, add_dir…) as words
/** @type {(text: unknown) => string} */
const underscoresToSpaces = text => String(text || '').replace(/_/g, ' ');

// Cut to a number of columns. East Asian wide characters (CJK, kana, hangul, fullwidth forms) take two, as they do
// on screen.
// Written as escapes: the compatibility block starts at \uf900, which looks like (and normalizes to) \u8c48.
const WIDE_CHARACTER = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
/** @type {(char: string) => number} */
const columnsOf = char => (WIDE_CHARACTER.test(char) ? 2 : 1);
/** @type {(text: string | null | undefined, maxColumns: number) => string} */
function truncateToColumns(text, maxColumns) {
  text = String(text ?? '');
  let width = 0;
  for (const char of text) width += columnsOf(char);
  if (width <= maxColumns) return text;
  let cut = '';
  width = 0;
  for (const char of text) {
    const columns = columnsOf(char);
    if (width + columns > maxColumns - 1) break;
    cut += char;
    width += columns;
  }
  return cut + '…';
}

// ---- numbers
// a decimal number in the language's own notation ("1.5" → "1,5")
/** @type {(number: number | string) => string} */
const localizeDecimal = number => (TEXT.decimalSeparator === '.' ? String(number) : String(number).replace('.', TEXT.decimalSeparator));
// a count and its noun: countOf(3, 'tool') → "3 tools" (the language sets the order)
/** @type {(count: number, noun: keyof PageText['nouns']) => string} */
const countOf = (count, noun) => TEXT.count(count, TEXT.nouns[noun](count));
// 1234 → "1.2k", 2500000 → "2.50M", 1042000000 → "1.04B"
/** @type {(number: number) => string} */
function formatCompactNumber(number) {
  if (number >= 1e9) return localizeDecimal((number / 1e9).toFixed(2)) + 'B';
  if (number >= 1e6) return localizeDecimal((number / 1e6).toFixed(2)) + 'M';
  if (number >= 1e3) return localizeDecimal((number / 1e3).toFixed(1)) + 'k';
  return String(number ?? 0);
}

// a size on disk: 512 B, 3.4 KB, 86.4 MB, 1.20 GB
/** @type {(bytes: number) => string} */
function formatBytes(bytes) {
  if (!(bytes >= 1024)) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 ** 2) return localizeDecimal((bytes / 1024).toFixed(1)) + ' KB';
  if (bytes < 1024 ** 3) return localizeDecimal((bytes / 1024 ** 2).toFixed(1)) + ' MB';
  return localizeDecimal((bytes / 1024 ** 3).toFixed(2)) + ' GB';
}

// ---- times
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const UNITS = TEXT.units;
/** @type {(number: number) => string} */
const twoDigits = number => String(number).padStart(2, '0');

/** @type {(ts: string | number | Date) => string} */
const formatTime = ts => new Date(ts).toLocaleTimeString(TIME_LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// how long something took: 450ms, 3.2s, 3m 05s, 2h 07m
/** @type {(ms: number | null | undefined) => string} */
function formatDuration(ms) {
  if (ms == null || isNaN(ms)) return '';
  if (ms < SECOND) return `${Math.round(ms)}${UNITS.ms}`;
  if (ms < MINUTE) return `${localizeDecimal((ms / SECOND).toFixed(1))}${UNITS.s}`;
  if (ms < HOUR) {
    const seconds = Math.round(ms / SECOND); // rounded first: 29m 59.6s is 30m 00s, not 29m 60s
    return `${Math.floor(seconds / 60)}${UNITS.m} ${twoDigits(seconds % 60)}${UNITS.s}`;
  }
  return `${Math.floor(ms / HOUR)}${UNITS.h} ${twoDigits(Math.floor(ms % HOUR / MINUTE))}${UNITS.m}`;
}

// a cost in US dollars, written the language's way: $0.42, $12.30, $123; under a cent, "<$0.01"
/** @type {Record<number, Intl.NumberFormat>} */
const USD_FORMATS = {};
/** @type {(usd: number) => string} */
function formatUsd(usd) {
  const digits = usd >= 100 ? 0 : 2;
  USD_FORMATS[digits] ??= new Intl.NumberFormat(TIME_LOCALE, { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits });
  return usd > 0 && usd < 0.01 ? '<' + USD_FORMATS[digits].format(0.01) : USD_FORMATS[digits].format(usd);
}

// a session's cost (features/cost on the server): its estimate in USD, or null when no step of it has a price
/** @type {(session: Pick<DashboardSession, 'cost'>) => number | null} */
const sessionCostOf = session => (session.cost?.priced ? session.cost.usd : null);
// some of its steps have no price, so the cost leaves them out
/** @type {(session: Pick<DashboardSession, 'cost'>) => boolean} */
const isCostPartial = session => session.cost?.unpriced > 0;

// how long ago, in one unit: 12s, 5m, 3h, 2d
/** @type {(ms: number) => string} */
function formatAge(ms) {
  if (ms < MINUTE) return `${Math.max(0, Math.round(ms / SECOND))}${UNITS.s}`;
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}${UNITS.m}`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}${UNITS.h}`;
  return `${Math.floor(ms / DAY)}${UNITS.d}`;
}

// the same by the minute, "just now" under one: for text that should not change every second
/** @type {(ts: string) => string} */
const formatAgoByMinute = ts => (Date.now() - Date.parse(ts) < MINUTE ? TEXT.justNow : formatAgo(ts));

// "5m ago", with hours and minutes under a day ("3h 12m ago")
/** @type {(ts: string) => string} */
function formatAgo(ts) {
  const ms = Date.now() - Date.parse(ts);
  if (ms < HOUR) return TEXT.ago(formatAge(ms));
  if (ms < DAY) return TEXT.ago(`${Math.floor(ms / HOUR)}${UNITS.h} ${Math.floor(ms % HOUR / MINUTE)}${UNITS.m}`);
  return TEXT.ago(formatAge(ms));
}

// an error as a hook gives it: text, or an object with a message
/** @type {(error: string | { message?: string } | null | undefined) => string} */
const errorText = error => (typeof error === 'string' ? error : error?.message || (error ? JSON.stringify(error) : ''));

// why a request failed: the server's error message, or the HTTP status when the reply is not JSON
/** @type {(response: Response) => Promise<string>} */
const failureOfResponse = async response => /** @type {{ error?: string }} */ (await response.json().catch(() => ({}))).error || `HTTP ${response.status}`;
