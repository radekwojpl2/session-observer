// Git repositories on disk, read only: the commits made in one, from its reflogs. A branch's reflog has an entry for
// each commit made on it ("commit: …", "commit (amend): …"), with the commit's sha and subject, so the branch it was
// made on stays known after a merge or a rebase; HEAD's reflog also has the commits made with no branch.
'use strict';
/** @import { ReflogCommit } from './git-types' */
const { execFile } = require('child_process');

const GIT_TIMEOUT_MS = 10000;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const FIELD = '\x1f';

// [{ sha, time (s), branch (null: none known), subject }] of the commits in the folder's repository's reflogs, a
// commit once; [] when the folder is gone or is no repository
/** @type {(folder: string) => Promise<ReflogCommit[]>} */
function reflogCommits(folder) {
  return new Promise(resolve => {
    const args = ['--no-pager', 'reflog', '--all', `--format=%H${FIELD}%ct${FIELD}%gD${FIELD}%gs${FIELD}%s`];
    const options = { cwd: folder, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } };
    try {
      execFile('git', args, options, (error, stdout) => resolve(error ? [] : commitsOfReflog(stdout)));
    } catch { resolve([]); } // (a folder name git cannot be given)
  });
}

// The branch of each commit: the branch reflog that has it, or else the branch HEAD was on then, from HEAD's own
// reflog ("checkout: moving from main to feat/x"): a branch deleted after its merge takes its reflog with it.
/** @type {(text: string) => ReflogCommit[]} */
function commitsOfReflog(text) {
  /** @type {Map<string, ReflogCommit>} */
  const bySha = new Map();
  /** @type {{ index: number, sha: string, action: string }[]} */
  const headEntries = [];
  for (const line of text.split('\n')) {
    const [sha, time, selector, action = '', ...subject] = line.split(FIELD);
    if (!sha) continue;
    const head = /^HEAD@\{(?<index>\d+)}$/.exec(selector || '');
    if (head) headEntries.push({ index: Number(head.groups?.index), sha, action });
    if (!/^commit\b/.test(action)) continue;
    const branch = /^refs\/heads\/(?<branch>.+)@\{\d+}$/.exec(selector || '')?.groups?.branch || null;
    const known = bySha.get(sha);
    if (known) { known.branch ||= branch; continue; }
    bySha.set(sha, { sha, time: Number(time), branch, subject: subject.join(FIELD).trim() });
  }
  let onBranch = null;
  for (const entry of headEntries.sort((a, b) => b.index - a.index)) { // oldest first
    const moved = /^checkout: moving from .+ to (?<to>.+)$/.exec(entry.action)?.groups?.to ?? /^rebase.*\(finish\): returning to refs\/heads\/(?<to>.+)$/.exec(entry.action)?.groups?.to;
    if (moved !== undefined) onBranch = /^[0-9a-f]{7,40}$/.test(moved) ? null : moved; // a sha: no branch
    else if (/^commit\b/.test(entry.action)) {
      const commit = bySha.get(entry.sha);
      if (commit) commit.branch ||= onBranch;
    }
  }
  return [...bySha.values()];
}

module.exports = { reflogCommits, commitsOfReflog };
