// Read now repository: for which agents it is on, in DATA_DIR/limits-read-now.json. It has the name of an environment
// variable, never a key.
'use strict';
/** @import { ReadNowSetting } from './limit-types' */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { record, str } = require('../../building-blocks/json-guards');

const file = path.join(DATA_DIR, 'limits-read-now.json');

/** @type {(agent: string) => ReadNowSetting} */
function readNowSetting(agent) {
  let saved = {};
  try { saved = record(record(JSON.parse(fs.readFileSync(file, 'utf8')))[agent]); } catch { /* none saved: off */ }
  const { on, keyVariable } = record(saved);
  return { on: on === true, keyVariable: str(keyVariable) ?? '' };
}

/** @type {(agent: string, setting: ReadNowSetting) => void} */
function saveReadNowSetting(agent, setting) {
  let saved = {};
  try { saved = record(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* the first one */ }
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ ...saved, [agent]: setting }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
}

module.exports = { readNowSetting, saveReadNowSetting };
