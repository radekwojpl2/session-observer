// Puts the status line filter (scripts/claude-statusline.js) before the user's own status line command in Claude Code's
// settings.json, or takes it out. CLI: scripts/setup-statusline.js, which shows the change and asks first.
//
// The command names a loader in the data folder, not this copy: the plugin's folder has another name after each update.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { isRecord, record, str } = require('../../building-blocks/json-guards');
const { writeOwnFile, removeOwnFile } = require('../kit/own-file');

// text: settings.json as it was read, null when there is none; before, after: the status line commands
/** @typedef {{ file: string, text: string | null, next: string, before: string | null, after: string | null }} SettingsChange */

const ROOT = path.join(__dirname, '..', '..', '..', '..'); // this copy of Session Observer
const LOADER = path.join(DATA_DIR, 'claude-statusline.js');
const MARK = '// Session Observer status line filter, written by'; // how a later run knows the file is ours
/** @type {(text: string) => boolean} */
const isOurs = text => text.startsWith(MARK);

// Loads the filter of the newest version beside the copy that wrote it, or of that copy when it is not in a version's
// folder (a clone). With none left it only passes the input on, so the user's status line still works.
/** @type {(root?: string) => string} */
const loaderSource = (root = ROOT) => `${MARK} scripts/setup-statusline.js.
// To take it out: npx session-observer@latest statusline --remove
'use strict';
const fs = require('fs');
const path = require('path');
const root = ${JSON.stringify(root)};
const isVersion = name => /^\\d+\\.\\d+\\.\\d+/.test(name);
const filterIn = folder => path.join(folder, 'scripts', 'claude-statusline.js');
let roots = [root];
try {
  const versions = path.dirname(root);
  if (isVersion(path.basename(root))) {
    roots = fs.readdirSync(versions).filter(isVersion)
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(name => path.join(versions, name));
  }
} catch { /* the folder is gone */ }
const filter = roots.map(filterIn).find(file => fs.existsSync(file));
if (filter) require(filter);
else if (!process.argv.includes('--quiet')) process.stdin.pipe(process.stdout);
`;

const settingsFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');

// the loader as a command. Forward slashes: Git Bash takes a backslash as an escape
function loaderCommand() {
  const file = LOADER.replace(/\\/g, '/');
  if (/["$`!\r\n]/.test(file)) throw new Error(`The path ${file} has a character that a shell changes. Set up the filter by hand (docs/guide.md).`);
  return `node "${file}"`;
}

// In ( ) the filter's output goes to all of the user's command, also when it is a list (a; b). A comment at its end
// must not hide the closing one.
/** @type {(command: string | null) => string} */
function withFilter(command) {
  if (!command) return `${loaderCommand()} --quiet`;
  return `${loaderCommand()} | ( ${command}${/[#\n]/.test(command) ? '\n' : ' '})`;
}

/** @type {(command: string | null) => boolean} */
const hasFilter = command => Boolean(command?.startsWith(loaderCommand()));

// the user's own command, exactly as it was; null when there was none
/** @type {(command: string) => string | null} */
function withoutFilter(command) {
  const rest = command.slice(loaderCommand().length);
  if (rest === ' --quiet') return null;
  if (!rest.startsWith(' | ( ') || !/[ \n]\)$/.test(rest)) throw new Error('The status line command was changed after the setup. Take the filter out of it by hand.');
  return rest.slice(' | ( '.length, -2);
}

// Claude Code runs the command with Git Bash, or with PowerShell when there is none. PowerShell can change the text it
// pipes between programs, so the filter would not leave the user's status line as it was.
/** @type {(env?: NodeJS.ProcessEnv) => boolean} */
function hasPosixShell(env = process.env) {
  if (process.platform !== 'win32') return true;
  const besideGit = (env.PATH || '').split(path.delimiter).filter(dir => dir && fs.existsSync(path.join(dir, 'git.exe')))
    .flatMap(dir => [path.join(dir, '..', 'bin', 'bash.exe'), path.join(dir, '..', '..', 'bin', 'bash.exe')]);
  const inProgramFiles = path.join(env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
  return [env.CLAUDE_CODE_GIT_BASH_PATH, ...besideGit, inProgramFiles].some(file => file && fs.existsSync(file));
}

/** @type {(file: string) => string | null} */
const readText = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

/** @type {(file: string, text: string) => Record<string, unknown>} */
function parseSettings(file, text) {
  /** @type {unknown} */
  let settings;
  try { settings = JSON.parse(text.replace(/^\uFEFF/, '') || '{}'); } catch { /* the error below */ }
  if (!isRecord(settings)) throw new Error(`${file} is not valid JSON. Correct it, then run this again.`);
  return settings;
}

// the settings as text again, with the indent and the line ends the file had
/** @type {(settings: Record<string, unknown>, text: string | null) => string} */
function settingsText(settings, text) {
  const indent = /^\uFEFF?\{\r?\n(?<indent>[ \t]+)"/.exec(text ?? '')?.[1] ?? '  ';
  const next = JSON.stringify(settings, null, indent) + (text === null || /\n$/.test(text) ? '\n' : '');
  return (text?.startsWith('\uFEFF') ? '\uFEFF' : '') + (text?.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next);
}

// what a setup, or a removal, changes in settings.json; null when there is nothing to change
/** @type {(removing: boolean) => SettingsChange | null} */
function plannedChange(removing) {
  const file = settingsFile(), text = readText(file);
  const settings = parseSettings(file, text ?? '{}');
  const statusLine = record(settings.statusLine), before = str(statusLine.command) || null;
  if (hasFilter(before) !== removing) return null;
  if (!removing && before && !hasPosixShell()) {
    throw new Error('Your status line runs in PowerShell, which can change its input on the way through the filter. Install Git for Windows, then run this again.');
  }
  const after = removing && before ? withoutFilter(before) : withFilter(before);
  if (after === null) delete settings.statusLine;
  else settings.statusLine = { ...statusLine, type: 'command', command: after };
  return { file, text, next: settingsText(settings, text), before, after };
}

// writes the loader, for this copy
function writeLoader() {
  if (!writeOwnFile(LOADER, loaderSource(), isOurs)) throw new Error(`${LOADER} exists and is not Session Observer's. Move it, then run this again.`);
}
const removeLoader = () => removeOwnFile(LOADER, isOurs);

// writes the change, unless settings.json is no longer what the change was made from. A link stays a link.
/** @type {(change: SettingsChange) => void} */
function applyChange({ file, text, next }) {
  if (readText(file) !== text) throw new Error(`${file} changed in the meantime. Nothing was written; run this again.`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const target = text === null ? file : fs.realpathSync(file);
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, next, { mode: text === null ? 0o600 : fs.statSync(target).mode });
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

// whether the filter runs, set up by the command or by hand; also when the settings cannot be read (nothing to advise)
function isFilterSetUp() {
  try {
    const file = settingsFile(), command = str(record(parseSettings(file, readText(file) ?? '{}').statusLine).command);
    return Boolean(command?.includes('claude-statusline.js'));
  } catch { return true; }
}

module.exports = { LOADER, isFilterSetUp, loaderSource, withFilter, withoutFilter, plannedChange, applyChange, writeLoader, removeLoader };
