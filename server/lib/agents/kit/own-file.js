// A file Session Observer puts into another tool's folder (an agent's plugin or extension loader), written and
// removed only when it is ours: one we create, or one whose text shows we wrote it. The file is opened once and
// checked through that handle, so it can't change between the check and the write.
'use strict';
const fs = require('fs');
const path = require('path');

// writes `text` to `file`, creating its folder; false (and nothing written) when the file is someone else's.
// `isOurs(text)`: whether an existing file's text is ours.
function writeOwnFile(file, text, isOurs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let fd, created = true;
  try {
    fd = fs.openSync(file, 'wx');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    fd = fs.openSync(file, 'r+');
    created = false;
  }
  try {
    if (!created && !isOurs(fs.readFileSync(fd, 'utf8'))) return false;
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, text, 0);
    return true;
  } finally {
    fs.closeSync(fd);
  }
}

// removes `file` when it is ours: 'removed', 'missing' (there was none) or 'not ours' (left as it is)
function removeOwnFile(file, isOurs) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return 'missing'; throw error; }
  if (!isOurs(text)) return 'not ours';
  fs.rmSync(file, { force: true });
  return 'removed';
}

module.exports = { writeOwnFile, removeOwnFile };
