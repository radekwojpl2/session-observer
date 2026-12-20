// The changes in a git repository on disk, read only: the files of commits, the files not committed, and one file's
// diff. Nothing the repository's own config or attributes name is run: no external diff, text conversion, filter, file
// monitor, hook, signature check or fetch. No git lock is taken, and no file outside the repository is read.
'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const GIT_TIMEOUT_MS = 10000;
const MAX_LIST_BYTES = 32 * 1024 * 1024;
const MAX_DIFF_BYTES = 2 * 1024 * 1024;
const MAX_UNTRACKED_BYTES = 1024 * 1024; // read of a file git does not track
const MAX_DIFF_LINES = 3000;
const MAX_LINE_CHARS = 1000;
const MAX_UNTRACKED_FILES = 500; // a folder of generated files git was not told to ignore
const READS_AT_ONCE = 16;

const SAFE_CONFIG = ['core.fsmonitor=false', 'core.hooksPath=/dev/null', 'log.showSignature=false', 'protocol.allow=never', 'core.quotePath=false'];
const ENVIRONMENT = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_LITERAL_PATHSPECS: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
// where a git hook that started the server was: not where a session's folder is
const OF_ANOTHER_REPOSITORY = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE'];
const DIFF_OPTIONS = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=dirty', '-M'];
const COMMIT_START = '\x01', FIELD = '\x1f';

class GitError extends Error {}

// what git prints → { text, cut }. cut: more than maxBytes came, and the rest is left out (only with cutLong)
function runGit(folder, args, { config = [], maxBytes = MAX_LIST_BYTES, cutLong = false } = {}) {
  return new Promise((resolve, reject) => {
    const settings = [...SAFE_CONFIG, ...config].flatMap(setting => ['-c', setting]);
    const env = { ...process.env, ...ENVIRONMENT };
    for (const name of OF_ANOTHER_REPOSITORY) delete env[name];
    const options = { cwd: folder, timeout: GIT_TIMEOUT_MS, maxBuffer: maxBytes, windowsHide: true, env };
    execFile('git', ['--no-pager', ...settings, ...args], options, (error, stdout, stderr) => {
      if (!error) return resolve({ text: stdout, cut: false });
      if (cutLong && error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve({ text: stdout, cut: true });
      reject(new GitError(String(stderr || error.message).trim().split('\n')[0]));
    });
  });
}

const isFolder = folder => { try { return fs.statSync(folder).isDirectory(); } catch { return false; } };

// The repository a folder is in → { state: 'ok', folder, top, roots, gitDir }, or { state: 'gone' | 'noRepository' |
// 'failed', error? }. roots: every way a path to its top folder can be written in the log: as the folder's own path
// has it, and as git has it (a link or a short Windows name in between is resolved there).
async function repositoryOf(folder) {
  if (!folder || !isFolder(folder)) return { state: 'gone' };
  try {
    const { text } = await runGit(folder, ['rev-parse', '--show-prefix', '--git-common-dir', '--show-toplevel']);
    const [prefix, commonDir, top] = text.split('\n').map(line => line.replace(/\r$/, ''));
    const depth = prefix.split('/').filter(Boolean).length;
    return { state: 'ok', folder, top, roots: [...new Set([path.resolve(folder, '../'.repeat(depth)), path.resolve(top)])], gitDir: path.resolve(folder, commonDir) };
  } catch (error) {
    if (/not a git repository|must be run in a work tree/i.test(error.message)) return { state: 'noRepository' };
    return { state: 'failed', error: error.message };
  }
}

// a path with its links and short names resolved, as git writes its folders; the path itself when nothing is there
function realPath(file) {
  try { return fs.realpathSync.native(file); } catch { return path.resolve(file); }
}

// the top folders of all the repository's worktrees: an agent can edit in one and commit from another folder
async function worktreesOf(repository) {
  const { text } = await runGit(repository.folder, ['worktree', 'list', '--porcelain']).catch(() => ({ text: '' }));
  return [...text.matchAll(/^worktree (?<folder>.+?)\r?$/gm)].map(match => path.resolve(match.groups.folder));
}

// ---- the files of a diff, as `--raw --numstat -z` prints them

const STATUS = { A: 'added', D: 'deleted', R: 'renamed' }; // any other one: 'modified'
const RAW_ENTRY = /^\n?:\d+ \d+ \S+ \S+ (?<status>[A-Z])\d*$/;
const COUNTS_ENTRY = /^\n?(?<added>\d+|-)\t(?<removed>\d+|-)\t(?<file>[^]*)$/;

// the files from the tokens (what git put between its NULs): { path, oldPath?, status, added, removed, binary }
function filesOfTokens(tokens) {
  const files = new Map();
  for (let index = 0; index < tokens.length; index++) {
    const raw = RAW_ENTRY.exec(tokens[index])?.groups;
    if (raw) {
      const moved = raw.status === 'R' || raw.status === 'C';
      const oldPath = moved ? tokens[++index] : null;
      const file = tokens[++index];
      if (file) files.set(file, { path: file, ...(raw.status === 'R' && { oldPath }), status: STATUS[raw.status] || 'modified', added: 0, removed: 0, binary: false });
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
async function commitFiles(repository, shas) {
  const commits = new Map();
  if (!shas.length) return commits;
  const { text } = await runGit(repository.top, ['log', '--no-walk=unsorted', '--ignore-missing', '--first-parent', '-m', `--format=${COMMIT_START}%H${FIELD}%P`,
    '--raw', '--numstat', '-z', ...DIFF_OPTIONS, ...shas, '--']);
  let sha = null, tokens = [];
  const take = () => { if (sha) commits.get(sha).files = filesOfTokens(tokens); tokens = []; };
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

// when each file was last in a commit of the branch, anyone's, since a time (ISO) → Map file → ISO time
async function lastCommitTimes(repository, since) {
  const times = new Map();
  const { text } = await runGit(repository.top, ['log', '--since=' + since, '--format=' + COMMIT_START + '%ct', '--name-only', '--no-renames', '-z', 'HEAD', '--']).catch(() => ({ text: '' })); // (no commit yet: git fails)
  let time = null;
  for (const token of text.split('\0')) {
    if (token.startsWith(COMMIT_START)) { time = new Date(Number(token.slice(1)) * 1000).toISOString(); continue; }
    const file = token.replace(/^\n/, '');
    if (file && !(times.get(file) > time)) times.set(file, time);
  }
  return times;
}

// ---- the files not committed

// The filters (clean, process) the repository's own config defines, turned off: comparing a file on disk would run
// them. Those of your own or the system's config (Git LFS) stay.
async function filtersTurnedOff(repository) {
  const { text } = await runGit(repository.folder, ['config', '--show-scope', '--null', '--name-only', '--get-regexp', '^filter\\..*']).catch(() => ({ text: '' })); // (none: git fails)
  const parts = text.split('\0');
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
const headOf = repository => runGit(repository.folder, ['rev-parse', '--quiet', '--verify', 'HEAD']).then(({ text }) => text.trim(), () => null);

// what the files on disk are compared with: the last commit, or an empty tree in a repository with no commit yet
const EMPTY_TREE = { sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904', sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321' };
async function baseOf(repository) {
  const head = await headOf(repository);
  if (head) return head;
  const format = await runGit(repository.folder, ['rev-parse', '--show-object-format']).catch(() => ({ text: 'sha1' }));
  return EMPTY_TREE[format.text.trim()] || EMPTY_TREE.sha1;
}

// the branch the folder is on, or null: none
const branchOf = repository => runGit(repository.folder, ['symbolic-ref', '--short', '-q', 'HEAD']).then(({ text }) => text.trim() || null, () => null);

// the text of a file git does not track → { text, cut }, { binary: true } or { unreadable: true }. Only a plain file
// in the repository's folder is read: not a link, and not a file behind a linked folder. It is opened first, and what is
// open is then checked, so it cannot be changed for another file in between. (Opening a pipe does not wait.)
const READ_NO_LINK = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
async function readUntracked(repository, file) {
  const full = path.join(repository.top, file);
  let handle = null;
  try {
    handle = await fs.promises.open(full, READ_NO_LINK);
    const opened = await handle.stat({ bigint: true }), named = await fs.promises.lstat(full, { bigint: true });
    const inside = path.relative(await fs.promises.realpath(repository.top), await fs.promises.realpath(full));
    if (!opened.isFile() || !named.isFile() || opened.ino !== named.ino || inside.startsWith('..') || path.isAbsolute(inside)) return { unreadable: true };
    const size = Number(opened.size), length = Math.min(size, MAX_UNTRACKED_BYTES);
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, 0);
    const content = buffer.subarray(0, bytesRead);
    return content.includes(0) ? { binary: true } : { text: content.toString('utf8'), cut: size > bytesRead };
  } catch {
    return { unreadable: true };
  } finally {
    await handle?.close();
  }
}

function linesOf(text) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

// a file git does not track, as filesOfTokens has the others; added null: not counted
async function untrackedFile(repository, name, isHidden) {
  const content = isHidden(name) ? {} : await readUntracked(repository, name);
  const isCounted = content.text !== undefined && !content.cut;
  return { path: name, status: 'added', untracked: true, added: isCounted ? linesOf(content.text).length : null, removed: 0, binary: !!content.binary };
}

// when a file was last written (ISO), or null: it is not there any more
const writtenAt = (repository, file) => fs.promises.lstat(path.join(repository.top, file)).then(({ mtimeMs }) => new Date(mtimeMs).toISOString(), () => null);

// The files that differ from the last commit, and those git does not track (but for the ones it ignores) → { files,
// left }. left: how many files git does not track are left out, past MAX_UNTRACKED_FILES. Each has writtenAt, too. isHidden(path): its content
// is not read.
async function uncommittedFiles(repository, isHidden) {
  const [config, base] = await Promise.all([filtersTurnedOff(repository), baseOf(repository)]);
  const [changed, untracked] = await Promise.all([
    runGit(repository.top, ['diff', '--raw', '--numstat', '-z', ...DIFF_OPTIONS, base, '--'], { config }),
    runGit(repository.top, ['ls-files', '--others', '--exclude-standard', '-z'], { config }),
  ]);
  const files = filesOfTokens(changed.text.split('\0'));
  const names = untracked.text.split('\0').filter(name => name && !name.endsWith('/')); // (a folder: a repository of its own)
  const shown = names.slice(0, MAX_UNTRACKED_FILES);
  for (let index = 0; index < shown.length; index += READS_AT_ONCE) {
    files.push(...await Promise.all(shown.slice(index, index + READS_AT_ONCE).map(name => untrackedFile(repository, name, isHidden))));
  }
  for (let index = 0; index < files.length; index += READS_AT_ONCE) {
    await Promise.all(files.slice(index, index + READS_AT_ONCE).map(async file => { file.writtenAt = await writtenAt(repository, file.path); }));
  }
  return { files, left: names.length - shown.length };
}

// ---- one file's diff: { hunks: [{ header, lines: [{ kind: 'same' | 'added' | 'removed', old, new, text }] }], cut }

function shownLine(text) {
  const line = text.replace(/\r$/, '');
  return line.length > MAX_LINE_CHARS ? line.slice(0, MAX_LINE_CHARS) + '…' : line;
}
const HUNK_HEADER = /^@@ -(?<old>\d+)(?:,(?<oldCount>\d+))? \+(?<new>\d+)(?:,(?<newCount>\d+))? @@/;

// the hunks of a patch. cutBefore: the patch itself ends early
function hunksOfPatch(text, cutBefore = false) {
  const hunks = [], lines = text.split('\n');
  let hunk = null, oldLine = 0, newLine = 0, oldLeft = 0, newLeft = 0, count = 0, cut = cutBefore;
  if (cutBefore) lines.pop(); // half a line
  for (const line of lines) {
    if (oldLeft <= 0 && newLeft <= 0) { // between hunks: the next one's header, or the names of a file
      const start = HUNK_HEADER.exec(line)?.groups;
      if (!start) continue;
      hunk = { header: shownLine(line), lines: [] };
      hunks.push(hunk);
      oldLine = Number(start.old);
      newLine = Number(start.new);
      oldLeft = Number(start.oldCount ?? 1);
      newLeft = Number(start.newCount ?? 1);
      continue;
    }
    if (line.startsWith('\\')) continue; // "\ No newline at end of file"
    if (++count > MAX_DIFF_LINES) { cut = true; break; }
    const content = shownLine(line.slice(1));
    if (line[0] === '+') { hunk.lines.push({ kind: 'added', old: null, new: newLine++, text: content }); newLeft--; }
    else if (line[0] === '-') { hunk.lines.push({ kind: 'removed', old: oldLine++, new: null, text: content }); oldLeft--; }
    else { hunk.lines.push({ kind: 'same', old: oldLine++, new: newLine++, text: content }); oldLeft--; newLeft--; }
  }
  return { hunks, cut };
}

const pathsOf = file => (file.oldPath ? [file.oldPath, file.path] : [file.path]);
const LONG_DIFF = { maxBytes: MAX_DIFF_BYTES, cutLong: true };

async function commitDiff(repository, sha, file) {
  const { text, cut } = await runGit(repository.top, ['log', '--no-walk=unsorted', '--first-parent', '-m', '--format=', '--patch', '-U3', ...DIFF_OPTIONS, sha, '--', ...pathsOf(file)], LONG_DIFF);
  return hunksOfPatch(text, cut);
}

async function uncommittedDiff(repository, file) {
  if (file.untracked) {
    const content = await readUntracked(repository, file.path);
    const lines = linesOf(content.text ?? '');
    const added = lines.slice(0, MAX_DIFF_LINES).map((text, index) => ({ kind: 'added', old: null, new: index + 1, text: shownLine(text) }));
    return { hunks: added.length ? [{ header: `@@ -0,0 +1,${lines.length} @@`, lines: added }] : [], cut: !!content.cut || lines.length > added.length };
  }
  const [config, base] = await Promise.all([filtersTurnedOff(repository), baseOf(repository)]);
  const { text, cut } = await runGit(repository.top, ['diff', '--patch', '-U3', ...DIFF_OPTIONS, base, '--', ...pathsOf(file)], { config, ...LONG_DIFF });
  return hunksOfPatch(text, cut);
}

module.exports = { isFolder, repositoryOf, realPath, worktreesOf, branchOf, headOf, commitFiles, lastCommitTimes, uncommittedFiles, commitDiff, uncommittedDiff, hunksOfPatch, MAX_DIFF_LINES };
