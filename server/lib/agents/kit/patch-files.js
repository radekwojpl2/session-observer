// The files a patch changes, from its text. Codex's and OpenCode's apply_patch name each file on a line of its own
// ("*** Update File: a.ts", "*** Move to: b.ts"); omp's hashline patch puts each file's ops under "[a.ts#B686]", and
// "MV b.ts" moves it. The dashboard reads them the same way (server/dashboard/features/events/model/tool-groups.js).
'use strict';

const PATCH_FILE_LINE = /^(?:\*\*\* (?:(?:Add|Update|Delete) File|Move to): (?<marked>.+)|\[(?<hashline>.+)#[0-9A-Za-z]{2,8}\]|MV (?<moved>.+))$/;
const HASHLINE_HEADER = /^\[.+#[0-9A-Za-z]{2,8}\]\r?$/m;

// the patch in a call's input: Codex's command, OpenCode's patchText, omp's input
function patchTextOf(input) {
  const patch = input?.command ?? input?.patchText ?? input?.patch ?? input?.input ?? '';
  return Array.isArray(patch) ? patch.join('\n') : String(patch);
}

// omp's edit takes a hashline patch; pi's edit, of the same name, takes a path
const isHashlinePatch = input => typeof input?.input === 'string' && HASHLINE_HEADER.test(input.input);

const unquoted = name => name.replace(/^"(?<inner>.*)"$/, '$<inner>');

function patchedFiles(input) {
  const files = new Set();
  for (const line of patchTextOf(input).split(/\r?\n/)) {
    const groups = PATCH_FILE_LINE.exec(line)?.groups;
    if (groups) files.add(unquoted((groups.marked ?? groups.hashline ?? groups.moved).trim()));
  }
  return [...files];
}

module.exports = { patchedFiles, isHashlinePatch };
