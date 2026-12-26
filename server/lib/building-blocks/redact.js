// Secrets hidden before session text leaves the server (to a model: features/summaries, features/tags, features/explanations). The rules are the
// dashboard's own (server/dashboard/building-blocks/redact.js), run here in a context of their own, so the page and the
// server hide the same secrets.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RULES_FILE = path.join(__dirname, '..', '..', 'dashboard', 'building-blocks', 'redact.js');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(RULES_FILE, 'utf8'), context, { filename: RULES_FILE });

// the text with its secrets as •••
/** @type {(text: unknown) => string} */
const redactSecrets = text => context.redactSecrets(String(text));
// a value with every string in it redacted, as a copy (a key named like a secret has its value hidden)
/** @type {(value: unknown) => unknown} */
const redactValue = value => JSON.parse(JSON.stringify(context.redactValue(value)) ?? 'null');

module.exports = { redactSecrets, redactValue };
