// Installs or removes Session Observer's hooks for Copilot CLI: a file of its own, session-observer.json, in
// $COPILOT_HOME/hooks (by default ~/.copilot/hooks). Copilot reads every file there, so no other file changes.
// CLIs: scripts/setup-copilot.js, and `session-observer install copilot` (scripts/cli.js) through `installer`.
'use strict';
/** @import { AgentInstaller } from '../kit/agent-types' */
const fs = require('fs');
const path = require('path');
const { list, record, str } = require('../../building-blocks/json-guards');
const { writeOwnFile, removeOwnFile } = require('../kit/own-file');
const { copilotHome } = require('./session-files');

const ROOT = path.join(__dirname, '..', '..', '..', '..'); // this copy of Session Observer
const HOOK_SCRIPT = path.join(ROOT, 'scripts', 'hook.js');
const EVENTS = ['sessionStart', 'sessionEnd', 'userPromptSubmitted', 'userPromptTransformed', 'preToolUse', 'postToolUse', 'postToolUseFailure',
  'permissionRequest', 'subagentStart', 'subagentStop', 'preCompact', 'agentStop', 'notification', 'errorOccurred'];
const TIMEOUT_SEC = 10; // Copilot waits for a hook; after this it goes on without it

// Copilot denies a tool call when its preToolUse hook fails, and node fails when this copy has moved or gone (an update
// deletes the old folder): so the command ends with "exit 0", which bash and PowerShell both know
/** @type {(event: string) => string} */
const commandFor = event => `node "${HOOK_SCRIPT}" ${event} --agent copilot; exit 0`;
const OUR_COMMAND = /^node "(?<root>.+?)[\\/]+scripts[\\/]+hook\.js" \w+ --agent copilot; exit 0$/;

const fileText = () => JSON.stringify({
  version: 1,
  hooks: Object.fromEntries(EVENTS.map(event => [event, [{ type: 'command', command: commandFor(event), timeoutSec: TIMEOUT_SEC }]])),
}, null, 2) + '\n';

// the commands a hooks file runs; none when it is not one
/** @type {(text: string) => (string | undefined)[]} */
function commandsIn(text) {
  let config;
  try { config = JSON.parse(text); } catch { return []; }
  return Object.values(record(record(config).hooks)).flatMap(entries => list(entries).map(entry => str(record(entry).command)));
}
// the file is ours when every command in it is: one with a hook of yours added is yours
/** @type {(text: string) => boolean} */
function isOurs(text) {
  const commands = commandsIn(text);
  return commands.length > 0 && commands.every(command => command !== undefined && OUR_COMMAND.test(command));
}

/** @type {(env?: NodeJS.ProcessEnv) => string} */
const hooksFile = (env = process.env) => path.join(copilotHome(env), 'hooks', 'session-observer.json');

// writes the hooks file and returns its path; throws when a file of that name is someone else's
/** @type {(env?: NodeJS.ProcessEnv) => string} */
function install(env = process.env) {
  const file = hooksFile(env);
  if (!writeOwnFile(file, fileText(), isOurs)) throw new Error(`${file} exists and is not only Session Observer's. Move it, then run this again.`);
  return file;
}

// takes the hooks file out; null when there was none; throws when it is someone else's
/** @type {(env?: NodeJS.ProcessEnv) => string | null} */
function remove(env = process.env) {
  const file = hooksFile(env);
  const removed = removeOwnFile(file, isOurs);
  if (removed === 'not ours') throw new Error(`${file} is not only Session Observer's; left as it is.`);
  return removed === 'removed' ? file : null;
}

// the copy of Session Observer the hooks run ({ root }), or null when there are none of ours
/** @type {(env?: NodeJS.ProcessEnv) => { root: string } | null} */
function installed(env = process.env) {
  let text;
  try { text = fs.readFileSync(hooksFile(env), 'utf8'); } catch { return null; }
  const root = isOurs(text) && OUR_COMMAND.exec(commandsIn(text)[0] || '')?.groups?.root;
  return root ? { root } : null;
}

// what `session-observer install` and `update` use (scripts/cli.js)
const installer = /** @satisfies {AgentInstaller} */ ({
  /** @param {NodeJS.ProcessEnv} [env] */
  isSetUp: (env = process.env) => fs.existsSync(copilotHome(env)),
  installed,
  /** @param {NodeJS.ProcessEnv} [env] */
  install: (env = process.env) => install(env),
  next: 'Restart Copilot CLI: it reads hooks when a session starts.',
});

module.exports = { install, remove, installed, hooksFile, installer };
