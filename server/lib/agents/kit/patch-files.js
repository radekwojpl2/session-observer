// The files a patch changes, from a call's input. The rules are the dashboard's own
// (server/dashboard/building-blocks/patch-files.js), run here in a context of their own, so both name the same files.
// They are read at the first patch: the installers load the agents too, and need no dashboard for it.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RULES_FILE = path.join(__dirname, '..', '..', '..', 'dashboard', 'building-blocks', 'patch-files.js');
/** @type {import('vm').Context | null} */
let context = null;
function rules() {
  if (!context) {
    const created = vm.createContext({});
    vm.runInContext(fs.readFileSync(RULES_FILE, 'utf8'), created, { filename: RULES_FILE });
    context = created;
  }
  return context;
}

/** @type {(input: unknown) => string[]} */
const patchedFiles = input => [...rules().patchedFiles(input)];
/** @type {(input: unknown) => boolean} */
const isHashlinePatch = input => rules().isHashlinePatch(input);

module.exports = { patchedFiles, isHashlinePatch };
