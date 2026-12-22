// A folder on disk, measured, read only: how many files it holds, their size, its last change and its largest entries.
// Links and junctions are neither followed nor counted, and the count stops at MAX_FILES.
'use strict';
const fs = require('fs');
const path = require('path');

const MAX_FILES = 100000;
const LARGEST_SHOWN = 5;
const STATS_AT_ONCE = 64; // file stats asked of the disk at the same time
const IS_NO_FOLDER = new Set(['ENOENT', 'ENOTDIR']);

const statOrNull = file => fs.promises.lstat(file).catch(() => null); // null: gone since it was listed, or not readable
const entriesOf = folder => fs.promises.readdir(folder, { withFileTypes: true }).catch(() => []);

// { path, files, bytes, lastChange, largest: [{ name, bytes }] }, or null when there is no such folder. A folder's name
// in `largest` ends with "/". moreFiles: true when it holds more than maxFiles: `files` and `bytes` are then of those
// counted, and `largest` is empty, as the rest could be larger.
async function measureFolder(folder, maxFiles = MAX_FILES) {
  let root, top;
  try {
    root = await fs.promises.lstat(folder);
    if (!root.isDirectory()) return null;
    top = await fs.promises.readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (IS_NO_FOLDER.has(error.code)) return null;
    throw error;
  }
  let files = 0, bytes = 0, lastChange = root.mtimeMs;
  const sizes = new Map(); // entry of the folder → its bytes
  const waiting = [{ folder, entries: top, entryName: null }]; // the folders to count, each in the entry it is under
  while (waiting.length) {
    const { folder: current, entries, entryName } = waiting.pop();
    const listed = entries || await entriesOf(current);
    for (const each of listed) if (each.isDirectory()) waiting.push({ folder: path.join(current, each.name), entries: null, entryName: entryName ?? each.name + '/' });
    const names = listed.filter(each => each.isFile()).map(each => each.name);
    if (entryName) lastChange = Math.max(lastChange, (await statOrNull(current))?.mtimeMs || 0);
    for (let index = 0; index < names.length; index += STATS_AT_ONCE) {
      const batch = names.slice(index, index + STATS_AT_ONCE);
      const stats = await Promise.all(batch.map(name => statOrNull(path.join(current, name))));
      for (const [at, stat] of stats.entries()) {
        if (!stat) continue;
        if (files === maxFiles) return { path: folder, files, moreFiles: true, bytes, lastChange: new Date(lastChange).toISOString(), largest: [] };
        files++;
        bytes += stat.size;
        lastChange = Math.max(lastChange, stat.mtimeMs);
        const name = entryName ?? batch[at];
        sizes.set(name, (sizes.get(name) || 0) + stat.size);
      }
    }
  }
  const largest = [...sizes].map(([name, size]) => ({ name, bytes: size })).sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name)).slice(0, LARGEST_SHOWN);
  return { path: folder, files, bytes, lastChange: new Date(lastChange).toISOString(), largest };
}

module.exports = { measureFolder, MAX_FILES };
