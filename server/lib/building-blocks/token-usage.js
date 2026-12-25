// Token counts from an API response's `usage`.
'use strict';
const { num } = require('./json-guards');

const ONE_MILLION_WINDOW = 1000000;

// everything the model was given for the request: uncached input, plus what was read from and written to the cache
/** @type {(usage: { input_tokens?: unknown, cache_read_input_tokens?: unknown, cache_creation_input_tokens?: unknown }) => number} */
const contextTokensOf = usage =>
  (num(usage.input_tokens) || 0) + (num(usage.cache_read_input_tokens) || 0) + (num(usage.cache_creation_input_tokens) || 0);

// a model id like "claude-opus-5-5[1m]" or "…-1m" has the 1M context window
/** @type {(modelId: string | null | undefined) => boolean} */
const hasOneMillionWindow = modelId => /\[1m]|-1m/i.test(modelId || '');

module.exports = { ONE_MILLION_WINDOW, contextTokensOf, hasOneMillionWindow };
