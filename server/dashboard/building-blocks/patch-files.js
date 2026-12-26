'use strict';
// Session Observer dashboard — the files a patch changes, from its text. The server reads patches with this file too
// (server/lib/agents/kit/patch-files.js), so the page and the server name the same files.
//   Codex's and OpenCode's apply_patch name each file on a line of its own ("*** Update File: a.ts", "*** Move to: b.ts");
// omp's hashline patch puts each file's ops under "[a.ts#B686]", and "MV b.ts" moves it.
const PATCH_FILE_LINE = /^(?:\*\*\* (?:(?:Add|Update|Delete) File|Move to): (?<marked>.+)|\[(?<hashline>.+)#[0-9A-Za-z]{2,8}\]|MV (?<moved>.+))$/;
const HASHLINE_HEADER = /^\[.+#[0-9A-Za-z]{2,8}\]\r?$/m;

/** @typedef {{ command?: unknown, patchText?: unknown, patch?: unknown, input?: unknown } | null | undefined} PatchInput */

// the patch in a call's input: Codex's command, OpenCode's patchText, omp's input
/** @type {(input: PatchInput) => string} */
function patchTextOf(input) {
  const patch = input?.command ?? input?.patchText ?? input?.patch ?? input?.input ?? '';
  return Array.isArray(patch) ? patch.join('\n') : String(patch);
}

// the files it adds, changes, deletes or moves to, each once
/** @param {PatchInput} input */
function patchedFiles(input) {
  const files = new Set();
  for (const line of patchTextOf(input).split(/\r?\n/)) {
    const names = PATCH_FILE_LINE.exec(line)?.groups;
    if (names) files.add((names.marked ?? names.hashline ?? names.moved).trim().replace(/^"(?<inner>.*)"$/, '$<inner>'));
  }
  return [...files];
}

// omp's edit takes a hashline patch in input.input; pi's edit, of the same name, takes a path and its edits
/** @param {PatchInput} input */
function isHashlinePatch(input) {
  return typeof input?.input === 'string' && HASHLINE_HEADER.test(input.input);
}
