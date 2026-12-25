'use strict';
// Session Observer dashboard — guards for data that can differ from its type while the page runs: what this browser saved
// (an older version of the dashboard may have written it) and what came as JSON. It is `unknown` to the type check until
// one of these says what it is, as with server/lib/building-blocks/json-guards.js on the server.

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/**
 * @param {unknown} value
 * @returns {value is string}
 */
const isString = value => typeof value === 'string';
/**
 * @param {unknown} value
 * @returns {value is boolean}
 */
const isBoolean = value => typeof value === 'boolean';

// a setting saved as JSON; undefined when there is none, and when it is not JSON
/** @type {(key: string) => unknown} */
function savedJson(key) {
  try { return JSON.parse(storage.get(key, 'null')) ?? undefined; } catch { return undefined; }
}

// a setting that is an object: its fields that pass isValue. {} when something else is saved
/**
 * @template Value
 * @param {string} key
 * @param {(value: unknown) => value is Value} isValue
 */
function savedRecord(key, isValue) {
  const saved = savedJson(key);
  /** @type {Record<string, Value>} */
  const kept = {};
  if (isRecord(saved)) for (const [name, value] of Object.entries(saved)) if (isValue(value)) kept[name] = value;
  return kept;
}

// a setting that is a list: its items that pass isItem. [] when something else is saved
/** @type {<Item>(key: string, isItem: (value: unknown) => value is Item) => Item[]} */
function savedList(key, isItem) {
  const saved = savedJson(key);
  return Array.isArray(saved) ? saved.filter(isItem) : [];
}
