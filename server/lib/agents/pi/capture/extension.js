// The Session Observer extension, running inside pi or omp. Neither runs hook commands: they load extensions, which
// subscribe to events in the agent's own process. scripts/setup-pi.js writes a one-line ES module into the agent's
// extensions folder that requires this file and exports forAgent('pi' | 'omp'). Every event goes through
// translate.js into the same log as the hook commands (scripts/hook.js). Like a hook, it must never break the agent:
// every handler swallows its errors and returns nothing, so it never blocks a tool or changes a result.
//   The extension runs in the agent's process, so a SessionStart keeps that process as the agent's (for Focus and
// Home's Running section), with no walk up the parents as a hook command needs. omp starts it under its launcher, omp.exe; the agent
// is the Bun process it starts, attached to the same terminal. A subagent's session (one with a parent) keeps none: it
// runs in its parent's process, whose window is its parent's, not its own.
'use strict';
/**
 * @import { HookScript, NativeEvent } from '../../kit/agent-types'
 * @import { PiHandlers } from '../translate-types'
 */
const path = require('path');
const { createPiTranslator } = require('../translate');

const HOOK_SCRIPT = path.join(__dirname, '..', '..', '..', '..', '..', 'scripts', 'hook.js');

/** @type {WeakSet<object>} */
const registered = new WeakSet(); // the extension APIs already subscribed to (both loaders may run in one process)

/** @type {(fn: () => void) => void} */
const quietly = fn => { try { fn(); } catch { /* never reach the agent */ } };

// the agent's own event as the log can hold it: one that can't be written as JSON keeps only its name
/** @type {(native: NativeEvent | null) => NativeEvent | null} */
function safeNative(native) {
  if (!native) return null;
  try { JSON.stringify(native); return native; } catch { return { event: native.event }; }
}

// the extension for one agent ('pi' or 'omp'): what pi and omp call with their extension API, once per session that
// loads extensions (omp: each subagent too). One translator serves all of them, so a subagent's session can be linked
// to the call that started it; each event is handled with the API of the session it came from.
/** @param {string} agent */
function forAgent(agent) {
  /** @type {PiHandlers | null} */
  let handlers = null;
  /** @type {() => PiHandlers} */
  function handlersOf() {
    if (handlers) return handlers;
    /** @type {HookScript} */
    const hook = require(HOOK_SCRIPT);
    const { ownAgentProcess } = require('../../../building-blocks/agent-window');
    const { noteLimit } = require('../../kit/limits');
    handlers = createPiTranslator({
      agent, noteLimit,
      emit: (eventName, sessionId, data, { native = null, parents = [] } = {}) =>
        hook.recordEvent({ ...data, session_id: sessionId, hook_event_name: eventName }, eventName, agent, parents, safeNative(native), null,
          eventName === 'SessionStart' && !parents.length ? ownAgentProcess() : null),
      // the dashboard server runs on Node; omp runs on Bun, so it is started with the node on PATH
      onSessionStart: () => { hook.ensureServer(process.versions.bun ? 'node' : process.execPath).catch(() => {}); },
    });
    return handlers;
  }

  /** @param {{ on?: unknown } | null | undefined} api */
  return function sessionObserver(api) {
    if (!api || typeof api.on !== 'function' || registered.has(api)) return;
    const events = /** @type {{ on: (name: string, handler: (event: unknown, ctx: unknown) => void) => void }} */ (api);
    registered.add(api);
    /** @type {PiHandlers} */
    let all;
    try { all = handlersOf(); } catch { return; } // no observer: no handlers, the agent runs as usual
    for (const name of Object.keys(all)) {
      quietly(() => events.on(name, (event, ctx) => { quietly(() => all[name](event, ctx, api)); }));
    }
  };
}

module.exports = { forAgent };
