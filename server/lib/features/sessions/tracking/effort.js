// Effort: the thinking level a session's main agent runs at now, and each level it switched to, in order (one entry
// per change; null: back to the model's default).
'use strict';

const EFFORTS_KEPT = 20; // thinking levels a session remembers switching between

// a thinking level the session runs at: the current one, and a new entry in its list when it changed
function noteEffort(session, level) {
  if (!level) return;
  session.effort = level;
  if (session.efforts[session.efforts.length - 1] === level) return;
  pushEffort(session, level);
}

// back to the model's default level, which the agent doesn't name: a null entry after a named level (a session that
// starts at the default and never names one keeps an empty list)
function noteDefaultEffort(session) {
  session.effort = null;
  if (!session.efforts.length || session.efforts[session.efforts.length - 1] === null) return;
  pushEffort(session, null);
}

function pushEffort(session, level) {
  session.efforts.push(level);
  if (session.efforts.length > EFFORTS_KEPT) session.efforts.shift();
}

module.exports = { noteEffort, noteDefaultEffort };
