// Guards for data from outside (transcripts, hook input, HTTP bodies, files on disk): it is `unknown` to the type
// check until one of these says what it is.
'use strict';

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// the value when it is of that type, or undefined
/** @type {(value: unknown) => string | undefined} */
const str = value => (typeof value === 'string' ? value : undefined);
/** @type {(value: unknown) => number | undefined} */
const num = value => (typeof value === 'number' ? value : undefined);

// the value, or an empty one when it is of another type
/** @type {(value: unknown) => Record<string, unknown>} */
const record = value => (isRecord(value) ? value : {});
/** @type {(value: unknown) => unknown[]} */
const list = value => (Array.isArray(value) ? value : []);

module.exports = { isRecord, str, num, record, list };
