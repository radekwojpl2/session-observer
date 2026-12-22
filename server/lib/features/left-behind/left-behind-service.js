// Left behind service: what a session left on disk, its scratchpad folder, measured when the Overview's card asks. It
// only reads. Requests for a folder that is being measured share the answer.
'use strict';
const path = require('path');
const { measureFolder } = require('./left-behind-repository');

const measuring = new Map(); // folder → its measurement that runs

// { path, files, bytes, lastChange, largest } (left-behind-repository.js), or {} when the session has no such folder
function sessionLeftBehind(session) {
  const folder = session.scratchpad;
  if (!folder || !path.isAbsolute(folder)) return Promise.resolve({});
  if (!measuring.has(folder)) {
    measuring.set(folder, measureFolder(folder).then(measured => measured || {}).finally(() => measuring.delete(folder)));
  }
  return measuring.get(folder);
}

module.exports = { sessionLeftBehind };
