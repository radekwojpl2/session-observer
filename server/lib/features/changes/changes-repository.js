// The changes in a git repository on disk, read only: the files of commits, the files not committed, and one file's
// diff. Nothing the repository's own config or attributes name is run: no external diff, text conversion, filter, file
// monitor, hook, signature check or fetch. No git lock is taken, and no file outside the repository is read.
'use strict';
/** @import { AddedWorktree, ChangedFile, CommitFiles, Diff, DiffLine, FileSide, FolderRepository, GitOptions, Hunk, Repository, UntrackedText } from './change-types' */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const GIT_TIMEOUT_MS = 10000;
const MAX_LIST_BYTES = 32 * 1024 * 1024;
const MAX_DIFF_BYTES = 2 * 1024 * 1024;
const MAX_UNTRACKED_BYTES = 1024 * 1024; // read of a file git does not track
const MAX_PREVIEW_BYTES = 5 * 1024 * 1024; // of one side of a binary file
const MAX_DIFF_LINES = 3000;
const MAX_LINE_CHARS = 1000;
const READS_AT_ONCE = 16;

const SAFE_CONFIG = ['core.fsmonitor=false', 'core.hooksPath=/dev/null', 'log.showSignature=false', 'protocol.allow=never', 'core.quotePath=false'];
const ENVIRONMENT = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_LITERAL_PATHSPECS: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
// where a git hook that started the server was: not where a session's folder is
const OF_ANOTHER_REPOSITORY = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE'];
const DIFF_OPTIONS = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=dirty', '--submodule=short', '-M', '--src-prefix=a/', '--dst-prefix=b/'];
const COMMIT_START = '\x01', FIELD = '\x1f';

class GitError extends Error {}

// what git prints → { text, cut }. cut: more than maxBytes came, and the rest is left out (only with cutLong). text is a
// Buffer with encoding 'buffer'
/** @type {(folder: string, args: string[], options?: GitOptions) => Promise<{ text: string, cut: boolean }>} */
function runGit(folder, args, { config = [], maxBytes = MAX_LIST_BYTES, cutLong = false, encoding = 'utf8' } = {}) {
  return new Promise((resolve, reject) => {
    const settings = [...SAFE_CONFIG, ...config].flatMap(setting => ['-c', setting]);
    /** @type {NodeJS.ProcessEnv} */
    const env = { ...process.env, ...ENVIRONMENT };
    for (const name of OF_ANOTHER_REPOSITORY) delete env[name];
    const options = { cwd: folder, timeout: GIT_TIMEOUT_MS, maxBuffer: maxBytes, windowsHide: true, env, encoding };
    execFile('git', ['--no-pager', ...settings, ...args], options, (error, stdout, stderr) => {
      if (!error) return resolve({ text: /** @type {string} */ (stdout), cut: false });
      if (cutLong && error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve({ text: /** @type {string} */ (stdout), cut: true });
      reject(new GitError(String(stderr || error.message).trim().split('\n')[0]));
    });
  });
}

/** @type {(folder: string) => boolean} */
const isFolder = folder => { try { return fs.statSync(folder).isDirectory(); } catch { return false; } };

// The repository a folder is in → { state: 'ok', folder, top, roots, gitDir }, or { state: 'gone' | 'noRepository' |
// 'failed', error? }. roots: every way a path to its top folder can be written in the log: as the folder's own path
// has it, and as git has it (a link or a short Windows name in between is resolved there).
/** @type {(folder: string | null) => Promise<FolderRepository>} */
async function repositoryOf(folder) {
  if (!folder || !isFolder(folder)) return { state: 'gone' };
  try {
    const { text } = await runGit(folder, ['rev-parse', '--show-prefix', '--git-common-dir', '--show-toplevel']);
    const [prefix, commonDir, top] = text.split('\n').map(line => line.replace(/\r$/, ''));
    const depth = prefix.split('/').filter(Boolean).length;
    return { state: 'ok', folder, top, roots: [...new Set([path.resolve(folder, '../'.repeat(depth)), path.resolve(top)])], gitDir: path.resolve(folder, commonDir) };
  } catch (error) {
    const { message } = /** @type {Error} */ (error);
    if (/not a git repository|must be run in a work tree/i.test(message)) return { state: 'noRepository' };
    return { state: 'failed', error: message };
  }
}

// a path with its links and short names resolved, as git writes its folders; the path itself when nothing is there
/** @type {(file: string) => string} */
function realPath(file) {
  try { return fs.realpathSync.native(file); } catch { return path.resolve(file); }
}

// the top folders of all the repository's worktrees: an agent can edit in one and commit from another folder
/** @type {(repository: Repository) => Promise<string[]>} */
async function worktreesOf(repository) {
  const { text } = await runGit(repository.folder, ['worktree', 'list', '--porcelain']).catch(() => ({ text: '' }));
  return [...text.matchAll(/^worktree (?<folder>.+?)\r?$/gm)].map(([, folder]) => path.resolve(folder));
}

// when git made a worktree (ISO), or null: git writes `commondir` in the worktree's own git folder then, and never again.
// Its `.git` is a file that names that folder.
/** @type {(folder: string) => Promise<string | null>} */
async function worktreeMadeAt(folder) {
  try {
    const gitFolder = /^gitdir: (?<gitFolder>.+?)\r?\n?$/.exec(await fs.promises.readFile(path.join(folder, '.git'), 'utf8'))?.[1];
    if (!gitFolder) return null;
    return (await fs.promises.stat(path.resolve(folder, gitFolder, 'commondir'))).mtime.toISOString();
  } catch {
    return null;
  }
}

// The worktrees added to the repository, without its main one and those whose folder is gone → { mainHead, worktrees:
// [{ folder, head, branch (null: detached), madeAt }] }. mainHead: the commit the main one is at, or null (a bare one)
/** @type {(repository: Repository) => Promise<{ mainHead: string | null, worktrees: AddedWorktree[] }>} */
async function addedWorktrees(repository) {
  const { text } = await runGit(repository.folder, ['worktree', 'list', '--porcelain']);
  /** @type {Record<string, string>[]} */
  const [main, ...added] = text.replace(/\r/g, '').split('\n\n').filter(entry => entry.trim())
    .map(entry => Object.fromEntries(entry.trim().split('\n').map(line => [line.split(' ', 1)[0], line.slice(line.indexOf(' ') + 1)])));
  const worktrees = added.map(entry => ({ folder: path.resolve(entry.worktree), head: entry.HEAD || null, branch: entry.branch?.replace(/^refs\/heads\//, '') || null }));
  const there = worktrees.filter(({ folder }) => isFolder(folder));
  return { mainHead: main?.HEAD || null, worktrees: await Promise.all(there.map(async each => ({ ...each, madeAt: await worktreeMadeAt(each.folder) }))) };
}

// how many commits of a folder are on no remote, and not in the main worktree (its commit: mainHead) either
/** @type {(repository: Repository, mainHead: string | null) => Promise<number>} */
async function countNotPushed(repository, mainHead) {
  const { text } = await runGit(repository.folder, ['rev-list', '--count', 'HEAD', '--not', '--remotes', ...(mainHead ? [mainHead] : [])]);
  return Number(text) || 0;
}

// ---- the files of a diff, as `--raw --numstat -z` prints them

/** @type {Record<string, string>} */
const STATUS = { A: 'added', D: 'deleted', R: 'renamed' }; // any other one: 'modified'
const RAW_ENTRY = /^\n?:\d+ \d+ (?<oldBlob>\S+) (?<blob>\S+) (?<status>[A-Z])\d*$/;
const COUNTS_ENTRY = /^\n?(?<added>\d+|-)\t(?<removed>\d+|-)\t(?<file>[^]*)$/;

// the files from the tokens (what git put between its NULs): { path, oldPath?, status, oldBlob, blob, added, removed, binary }.
// oldBlob, blob: git's ids of the content before and after, the same for the same content; all zeros: none, or not known
/** @type {(tokens: string[]) => ChangedFile[]} */
function filesOfTokens(tokens) {
  /** @type {Map<string, ChangedFile>} */
  const files = new Map();
  for (let index = 0; index < tokens.length; index++) {
    const raw = RAW_ENTRY.exec(tokens[index])?.groups;
    if (raw) {
      const moved = raw.status === 'R' || raw.status === 'C';
      const oldPath = moved ? tokens[++index] : null;
      const file = tokens[++index];
      if (file) files.set(file, { path: file, ...(raw.status === 'R' && { oldPath }), status: STATUS[raw.status] || 'modified', oldBlob: raw.oldBlob, blob: raw.blob, added: 0, removed: 0, binary: false });
      continue;
    }
    const counts = COUNTS_ENTRY.exec(tokens[index])?.groups;
    if (!counts) continue;
    if (!counts.file) index += 2; // a moved file: its old and its new name follow
    const entry = files.get(counts.file || tokens[index]);
    if (entry) Object.assign(entry, { added: Number(counts.added) || 0, removed: Number(counts.removed) || 0, binary: counts.added === '-' });
  }
  return [...files.values()];
}

// The files of each commit, against its first parent → Map sha → { parent, parents, files }. A commit the repository no longer
// has is left out.
/** @type {(repository: Repository, shas: string[]) => Promise<Map<string, CommitFiles>>} */
async function commitFiles(repository, shas) {
  /** @type {Map<string, CommitFiles>} */
  const commits = new Map();
  if (!shas.length) return commits;
  const { text } = await runGit(repository.top, ['log', '--no-walk=unsorted', '--ignore-missing', '--first-parent', '-m', `--format=${COMMIT_START}%H${FIELD}%P`,
    '--raw', '--no-abbrev', '--numstat', '-z', ...DIFF_OPTIONS, ...shas, '--']);
  /** @type {string | null} */
  let sha = null;
  /** @type {string[]} */
  let tokens = [];
  const take = () => {
    const commit = sha && commits.get(sha);
    if (commit) commit.files = filesOfTokens(tokens);
    tokens = [];
  };
  for (const token of text.split('\0')) {
    if (!token.startsWith(COMMIT_START)) { tokens.push(token); continue; }
    take();
    const [own, parents] = token.slice(1).split(FIELD);
    sha = own;
    const all = parents.trim().split(' ').filter(Boolean);
    commits.set(sha, { parent: all[0] || null, parents: all, files: [] });
  }
  take();
  return commits;
}

// when each file was last in a commit of the branch, anyone's, since a time (ISO) → Map file → ISO time. It is the time
// the commit was first made: an amend that only changes the message does not commit what was edited in between.
/** @type {(repository: Repository, since: string) => Promise<Map<string, string>>} */
async function lastCommitTimes(repository, since) {
  /** @type {Map<string, string>} */
  const times = new Map();
  const { text } = await runGit(repository.top, ['log', '--since=' + since, '--format=' + COMMIT_START + '%at', '--name-only', '--no-renames', '-z', 'HEAD', '--']).catch(() => ({ text: '' })); // (no commit yet: git fails)
  let time = ''; // (git prints a commit's time before its files)
  for (const token of text.split('\0')) {
    if (token.startsWith(COMMIT_START)) { time = new Date(Number(token.slice(1)) * 1000).toISOString(); continue; }
    const file = token.replace(/^\n/, '');
    if (file && !((times.get(file) ?? '') > time)) times.set(file, time);
  }
  return times;
}

// ---- the files not committed

// The filters (clean, process) the repository's own config defines, turned off: comparing a file on disk would run
// them. Those of your own or the system's config (Git LFS) stay.
/** @type {(repository: Pick<Repository, 'folder'>) => Promise<string[]>} */
async function filtersTurnedOff(repository) {
  const { text } = await runGit(repository.folder, ['config', '--show-scope', '--null', '--name-only', '--get-regexp', '^filter\\..*']).catch(() => ({ text: '' })); // (none: git fails)
  const parts = text.split('\0');
  /** @type {Set<string>} */
  const names = new Set();
  for (let index = 0; index + 1 < parts.length; index += 2) {
    if (parts[index] !== 'local' && parts[index] !== 'worktree') continue;
    const name = parts[index + 1].slice('filter.'.length, parts[index + 1].lastIndexOf('.'));
    if (/[=\n]/.test(name)) throw new GitError('the repository defines a filter that cannot be turned off');
    names.add(name);
  }
  return [...names].flatMap(name => [`filter.${name}.clean=`, `filter.${name}.smudge=`, `filter.${name}.process=`, `filter.${name}.required=false`]);
}

// the commit the folder is at, or null: none yet
/** @type {(repository: Repository) => Promise<string | null>} */
const headOf = repository => runGit(repository.folder, ['rev-parse', '--quiet', '--verify', 'HEAD']).then(({ text }) => text.trim(), () => null);

// what the files on disk are compared with: the last commit, or an empty tree in a repository with no commit yet
/** @type {Record<string, string>} */
const EMPTY_TREE = { sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904', sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321' };
/** @type {(repository: Repository) => Promise<string>} */
async function baseOf(repository) {
  const head = await headOf(repository);
  if (head) return head;
  const format = await runGit(repository.folder, ['rev-parse', '--show-object-format']).catch(() => ({ text: 'sha1' }));
  return EMPTY_TREE[format.text.trim()] || EMPTY_TREE.sha1;
}

// the branch the folder is on, or null: none
/** @type {(repository: Repository) => Promise<string | null>} */
const branchOf = repository => runGit(repository.folder, ['symbolic-ref', '--short', '-q', 'HEAD']).then(({ text }) => text.trim() || null, () => null);

// the start of a file on disk → { content, size }, or null when it cannot be read. Only a plain file in the repository's
// folder is read: not a link, and not a file behind a linked folder. It is opened first, and what is
// open is then checked, so it cannot be changed for another file in between. (Opening a pipe does not wait.)
const READ_NO_LINK = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
/** @type {(repository: Repository, file: string, maxBytes: number) => Promise<{ content: Buffer, size: number } | null>} */
async function readOnDisk(repository, file, maxBytes) {
  const full = path.join(repository.top, file);
  /** @type {import('fs').promises.FileHandle | null} */
  let handle = null;
  try {
    handle = await fs.promises.open(full, READ_NO_LINK);
    const opened = await handle.stat({ bigint: true }), named = await fs.promises.lstat(full, { bigint: true });
    const inside = path.relative(await fs.promises.realpath(repository.top), await fs.promises.realpath(full));
    if (!opened.isFile() || !named.isFile() || opened.ino !== named.ino || inside.startsWith('..') || path.isAbsolute(inside)) return null;
    const size = Number(opened.size), length = Math.min(size, maxBytes);
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, 0);
    return { content: buffer.subarray(0, bytesRead), size };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

// the text of a file git does not track → { text, cut }, { binary: true } or { unreadable: true }
/** @type {(repository: Repository, file: string) => Promise<UntrackedText>} */
async function readUntracked(repository, file) {
  const read = await readOnDisk(repository, file, MAX_UNTRACKED_BYTES);
  if (!read) return { unreadable: true };
  return read.content.includes(0) ? { binary: true } : { text: read.content.toString('utf8'), cut: read.size > read.content.length };
}

/** @type {(text: string) => string[]} */
function linesOf(text) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** @type {<Item>(list: Item[], work: (item: Item) => Promise<void>) => Promise<void>} */
const inBatches = async (list, work) => { for (let index = 0; index < list.length; index += READS_AT_ONCE) await Promise.all(list.slice(index, index + READS_AT_ONCE).map(work)); };

// the files git does not track, but for the ones it ignores
/** @type {(repository: Pick<Repository, 'folder' | 'top'>, config?: string[]) => Promise<string[]>} */
async function untrackedFiles(repository, config) {
  const { text } = await runGit(repository.top, ['ls-files', '--others', '--exclude-standard', '-z'], { config: config || await filtersTurnedOff(repository) });
  return text.split('\0').filter(name => name && !name.endsWith('/')); // (a folder: a repository of its own)
}

// The files that differ from the last commit, and those git does not track (but for the ones it ignores), whose lines are
// not counted yet: { path, status, untracked: true }
/** @type {(repository: Repository) => Promise<ChangedFile[]>} */
async function uncommittedFiles(repository) {
  const [config, base] = await Promise.all([filtersTurnedOff(repository), baseOf(repository)]);
  const [changed, untracked] = await Promise.all([
    runGit(repository.top, ['diff', '--raw', '--numstat', '-z', ...DIFF_OPTIONS, base, '--'], { config }),
    untrackedFiles(repository, config),
  ]);
  return [...filesOfTokens(changed.text.split('\0')), ...untracked.map(name => ({ path: name, status: 'added', untracked: true }))];
}

// counts the lines of the files git does not track; added null: not counted. isHidden(path): its content is not read
/** @type {(repository: Repository, files: ChangedFile[], isHidden: (path: string) => boolean) => Promise<void>} */
const countLines = (repository, files, isHidden) => inBatches(files.filter(file => file.untracked), async file => {
  /** @type {UntrackedText} */
  const content = isHidden(file.path) ? {} : await readUntracked(repository, file.path);
  const isCounted = content.text !== undefined && !content.cut;
  Object.assign(file, { added: isCounted ? linesOf(content.text ?? '').length : null, removed: 0, binary: !!content.binary });
});

// A file on disk → { changedAt, size }. changedAt (ISO): when it was written, or also only moved, which keeps the time
// it was written. One that is gone: when its folder, or the first one above that is still there, last had a file added
// or taken away: the file went then, or before. size: its bytes; null when it is gone.
/** @type {(repository: Repository, file: string) => Promise<{ changedAt: string | null, size: number | null }>} */
async function onDisk(repository, file) {
  /** @type {(name: string) => Promise<import('fs').Stats | null>} */
  const stats = name => fs.promises.lstat(path.join(repository.top, name)).catch(() => null);
  const own = await stats(file);
  if (own) return { changedAt: new Date(Math.max(own.mtimeMs, own.ctimeMs)).toISOString(), size: own.size };
  for (let folder = path.posix.dirname(file); ; folder = path.posix.dirname(folder)) {
    const found = await stats(folder);
    if (found) return { changedAt: new Date(found.mtimeMs).toISOString(), size: null };
    if (folder === '.') return { changedAt: null, size: null };
  }
}
// sets changedAt and size of each file
/** @type {(repository: Repository, files: ChangedFile[]) => Promise<void>} */
const readTimes = (repository, files) => inBatches(files, async file => { Object.assign(file, await onDisk(repository, file.path)); });

// ---- one file's diff: { hunks: [{ header, lines: [{ kind: 'same' | 'added' | 'removed', old, new, text }] }], cut }

/** @type {(text: string) => string} */
function shownLine(text) {
  const line = text.replace(/\r$/, '');
  return line.length > MAX_LINE_CHARS ? line.slice(0, MAX_LINE_CHARS) + '…' : line;
}
const HUNK_HEADER = /^@@ -(?<old>\d+)(?:,(?<oldCount>\d+))? \+(?<new>\d+)(?:,(?<newCount>\d+))? @@/;

// a name as a patch has it: in quotes, when it has characters that git writes as codes
const CODED = /[\x00-\x1f\x7f"\\]/g;
/** @type {Record<string, string>} */
const CODES = { '\x07': '\\a', '\b': '\\b', '\t': '\\t', '\n': '\\n', '\v': '\\v', '\f': '\\f', '\r': '\\r', '"': '\\"', '\\': '\\\\' };
/** @type {(name: string) => string} */
const nameInPatch = name => (name.search(CODED) < 0 ? name : `"${name.replace(CODED, char => CODES[char] ?? '\\' + char.charCodeAt(0).toString(8).padStart(3, '0'))}"`);

// The hunks of one file in a patch. file null: of every file in it. Git also gives the files in a folder that now has the
// name the file had, and those are not asked for. cutBefore: the patch itself ends early
/** @type {(text: string, cutBefore?: boolean, file?: string | null) => Diff} */
function hunksOfPatch(text, cutBefore = false, file = null) {
  /** @type {Hunk[]} */
  const hunks = [];
  const lines = text.split('\n');
  const removed = file && `--- ${nameInPatch('a/' + file)}`, added = file && `+++ ${nameInPatch('b/' + file)}`;
  /** @type {Hunk} */
  let hunk = { header: '', lines: [] };
  let oldLine = 0, newLine = 0, oldLeft = 0, newLeft = 0, count = 0, cut = cutBefore;
  let isRemoved = false, isOwn = !file;
  if (cutBefore) lines.pop(); // half a line
  for (const line of lines) {
    if (oldLeft <= 0 && newLeft <= 0) { // between hunks: the next one's header, or the names of a file
      const start = HUNK_HEADER.exec(line)?.groups;
      if (!start) {
        const name = line.replace(/\t?\r?$/, ''); // (a name with a space has a tab after it)
        if (file && line.startsWith('--- ')) isRemoved = name === removed;
        if (file && line.startsWith('+++ ')) isOwn = name === added || (isRemoved && name === '+++ /dev/null');
        continue;
      }
      hunk = { header: shownLine(line), lines: [] };
      if (isOwn) hunks.push(hunk);
      oldLine = Number(start.old);
      newLine = Number(start.new);
      oldLeft = Number(start.oldCount ?? 1);
      newLeft = Number(start.newCount ?? 1);
      continue;
    }
    if (line.startsWith('\\')) continue; // "\ No newline at end of file"
    if (isOwn && ++count > MAX_DIFF_LINES) { cut = true; break; }
    const content = shownLine(line.slice(1));
    if (line[0] === '+') { hunk.lines.push({ kind: 'added', old: null, new: newLine++, text: content }); newLeft--; }
    else if (line[0] === '-') { hunk.lines.push({ kind: 'removed', old: oldLine++, new: null, text: content }); oldLeft--; }
    else { hunk.lines.push({ kind: 'same', old: oldLine++, new: newLine++, text: content }); oldLeft--; newLeft--; }
  }
  return { hunks, cut };
}

/** @type {(file: ChangedFile) => string[]} */
const pathsOf = file => (file.oldPath ? [file.oldPath, file.path] : [file.path]);
const LONG_DIFF = { maxBytes: MAX_DIFF_BYTES, cutLong: true };

/** @type {(repository: Repository, sha: string, file: ChangedFile) => Promise<Diff>} */
async function commitDiff(repository, sha, file) {
  const { text, cut } = await runGit(repository.top, ['log', '--no-walk=unsorted', '--first-parent', '-m', '--format=', '--patch', '-U3', ...DIFF_OPTIONS, sha, '--', ...pathsOf(file)], LONG_DIFF);
  return hunksOfPatch(text, cut, file.path);
}

/** @type {(repository: Repository, file: ChangedFile) => Promise<Diff>} */
async function uncommittedDiff(repository, file) {
  if (file.untracked) {
    const content = await readUntracked(repository, file.path);
    const lines = linesOf(content.text ?? '');
    /** @type {DiffLine[]} */
    const added = lines.slice(0, MAX_DIFF_LINES).map((text, index) => ({ kind: 'added', old: null, new: index + 1, text: shownLine(text) }));
    return { hunks: added.length ? [{ header: `@@ -0,0 +1,${lines.length} @@`, lines: added }] : [], cut: !!content.cut || lines.length > added.length };
  }
  const [config, base] = await Promise.all([filtersTurnedOff(repository), baseOf(repository)]);
  const { text, cut } = await runGit(repository.top, ['diff', '--patch', '-U3', ...DIFF_OPTIONS, base, '--', ...pathsOf(file)], { config, ...LONG_DIFF });
  return hunksOfPatch(text, cut, file.path);
}

// ---- a binary file, before and after: each { content, size }, with content null when it is over MAX_PREVIEW_BYTES; or
// { unreadable: true }; or null: the file was not there

// a content git holds, as it is stored: no filter or text conversion runs
/** @type {(repository: Repository, blob: string) => Promise<FileSide>} */
async function readBlob(repository, blob) {
  try {
    const size = Number((await runGit(repository.top, ['cat-file', '-s', blob])).text);
    if (size > MAX_PREVIEW_BYTES) return { content: null, size };
    return { content: /** @type {Buffer} */ (/** @type {unknown} */ ((await runGit(repository.top, ['cat-file', 'blob', blob], { maxBytes: MAX_PREVIEW_BYTES + 1, encoding: 'buffer' })).text)), size };
  } catch {
    return { unreadable: true };
  }
}

/** @type {(repository: Repository, file: string) => Promise<FileSide>} */
async function readWhole(repository, file) {
  const read = await readOnDisk(repository, file, MAX_PREVIEW_BYTES);
  if (!read) return { unreadable: true };
  return { content: read.size > MAX_PREVIEW_BYTES ? null : read.content, size: read.size };
}

// isCommitted: the file after is the one of the commit; or else the one on disk
/** @type {(repository: Repository, file: ChangedFile, isCommitted: boolean) => Promise<{ before: FileSide | null, after: FileSide | null }>} */
async function binarySides(repository, file, isCommitted) {
  const [before, after] = await Promise.all([
    file.status === 'added' ? null : readBlob(repository, file.oldBlob ?? ''),
    file.status === 'deleted' ? null : isCommitted ? readBlob(repository, file.blob ?? '') : readWhole(repository, file.path),
  ]);
  return { before, after };
}

module.exports = { isFolder, repositoryOf, realPath, worktreesOf, addedWorktrees, countNotPushed, untrackedFiles, branchOf, headOf, commitFiles, lastCommitTimes, uncommittedFiles, countLines, readTimes, commitDiff, uncommittedDiff, binarySides, hunksOfPatch, MAX_DIFF_LINES, MAX_PREVIEW_BYTES };
