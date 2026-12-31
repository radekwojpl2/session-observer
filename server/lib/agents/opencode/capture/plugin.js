// The Session Observer plugin, running inside OpenCode (on Bun). OpenCode loads the small ES module setup.js writes
// into its plugin folder, which requires this file and exports createOpencodePlugin(). Every hook and bus event goes
// through translate.js into the same log as the hook commands (scripts/hook.js). Like a hook, it must never break
// OpenCode: every handler swallows its errors and returns nothing OpenCode would act on.
//   The plugin runs in OpenCode's process (opencode.exe, in the terminal), so a SessionStart keeps that process as the
// agent's, for Focus and Home's Running section. A subagent's session (one with a parent) keeps none: it runs in the same process, and
// its window is its parent's.
'use strict';
/** @import { Fields, HookScript } from '../../kit/agent-types' */
const os = require('os');
const path = require('path');
const { record } = require('../../../building-blocks/json-guards');
const { createOpencodeTranslator } = require('../translate');

const HOOK_SCRIPT = path.join(__dirname, '..', '..', '..', '..', '..', 'scripts', 'hook.js');
const AGENT = 'opencode';

/** @type {(fn: (input: Fields, output: Fields) => unknown) => (input?: unknown, output?: unknown) => Promise<void>} */
const quietly = fn => async (input, output) => { try { fn(record(input), record(output)); } catch { /* never reach OpenCode */ } };

function createOpencodePlugin() {
  return async () => {
    /** @type {HookScript} */
    let hook;
    /** @type {typeof import('../../../building-blocks/agent-window').ownAgentProcess} */
    let ownAgentProcess;
    /** @type {typeof import('../../kit/limits')} */
    let limits;
    try {
      hook = require(HOOK_SCRIPT);
      ({ ownAgentProcess } = require('../../../building-blocks/agent-window'));
      limits = require('../../kit/limits');
    } catch { return {}; } // no observer: no hooks, OpenCode runs as usual
    const translator = createOpencodeTranslator({
      emit: (eventName, sessionId, data, { native = null, parents = [], ts = null } = {}) =>
        hook.recordEvent({ ...data, session_id: sessionId, hook_event_name: eventName }, eventName, AGENT, parents, native, ts,
          eventName === 'SessionStart' && !parents.length ? ownAgentProcess() : null),
      noteLimit: limits.noteLimit,
      knownLimits: () => limits.knownLimits('opencode'),
      // OpenCode runs on Bun: the dashboard server is started with the node on PATH
      onFirstSession: () => { hook.ensureServer('node').catch(() => {}); },
      // OpenCode's database, by OpenCode's own environment (the server's can differ)
      databasePath: path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'opencode', 'opencode.db'),
    });
    return {
      event: quietly(({ event }) => translator.event(event)),
      'chat.message': quietly((input, output) => translator.chatMessage(input, output)),
      'chat.params': quietly((input, output) => translator.chatParams(input, output)),
      'experimental.chat.system.transform': quietly((input, output) => translator.systemTransform(input, output)),
      'tool.definition': quietly((input, output) => translator.toolDefinition(input, output)),
      'tool.execute.before': quietly((input, output) => translator.toolBefore(input, output)),
      'tool.execute.after': quietly((input, output) => translator.toolAfter(input, output)),
      'permission.ask': quietly(input => translator.permissionAsk(input)),
      'experimental.text.complete': quietly((input, output) => translator.textComplete(input, output)),
      'experimental.session.compacting': quietly(input => translator.compacting(input)),
      'shell.env': quietly((input, output) => translator.shellEnv(input, output)),
      dispose: quietly(() => translator.dispose()),
    };
  };
}

module.exports = { createOpencodePlugin };
