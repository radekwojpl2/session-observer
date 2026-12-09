'use strict';
// The export's inspect links (#session=<id>&turn=<n> or &tool=<id>) open the turn they name in Details:
// app/data.js, run with the dashboard globals it reads stubbed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SESSION = 's1';

// a session of `prompts` prompts, each followed by a tool call; the dashboard holds them from prompt `heldFrom` on
function dashboard({ prompts, heldFrom = 1, hash, selectedTurnKey = null }) {
  const events = [], turnBySeq = new Map();
  let seq = 0, turn = { key: 'prelude' };
  const push = (event, data) => { events.push({ session_id: SESSION, seq, event, data }); turnBySeq.set(seq, turn); seq++; };
  if (heldFrom === 1) push('SessionStart', {});
  for (let n = heldFrom; n <= prompts; n++) {
    turn = { key: 'turn-' + n };
    push('UserPromptSubmit', { prompt: 'prompt ' + n });
    push('PreToolUse', { tool_use_id: 'toolu_' + n });
    push('PostToolUse', { tool_use_id: 'toolu_' + n });
  }
  const selected = [];
  let closed = false;
  const context = vm.createContext({
    URLSearchParams,
    location: { hash },
    ALL_SESSIONS: 'all',
    state: { scope: SESSION, events, selectedTurnKey, sessions: new Map([[SESSION, { id: SESSION, turns: prompts }]]) },
    turnBySeq,
    selectTurn: (key, seq) => selected.push({ key, seq }),
    closeSelectedTurn: () => { closed = true; },
    viewNeedsDrawing: false,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../server/dashboard/app/data.js'), 'utf8'), context, { filename: 'data.js' });
  vm.runInContext('selectTarget(targetFromAddress())', context);
  return { selected, events, closed };
}

test('a turn link opens the turn of that prompt, counted as the export counts them', () => {
  assert.deepEqual(dashboard({ prompts: 4, hash: `#session=${SESSION}&turn=3` }).selected, [{ key: 'turn-3', seq: undefined }]);
  assert.deepEqual(dashboard({ prompts: 4, hash: `#session=${SESSION}&turn=0` }).selected, [{ key: 'prelude', seq: undefined }]);
});

test('a tool call link opens its turn at the call', () => {
  const { selected, events } = dashboard({ prompts: 4, hash: `#session=${SESSION}&tool=toolu_2` });
  const call = events.find(event => event.event === 'PreToolUse' && event.data.tool_use_id === 'toolu_2');
  assert.deepEqual(selected, [{ key: 'turn-2', seq: call.seq }]);
});

test('turn numbers still match when the dashboard holds only the newest prompts', () => {
  assert.deepEqual(dashboard({ prompts: 40, heldFrom: 31, hash: `#session=${SESSION}&turn=35` }).selected, [{ key: 'turn-35', seq: undefined }]);
  assert.deepEqual(dashboard({ prompts: 40, heldFrom: 31, hash: `#session=${SESSION}&turn=20` }).selected, [], 'a prompt it lacks');
  assert.deepEqual(dashboard({ prompts: 40, heldFrom: 31, hash: `#session=${SESSION}&turn=0` }).selected, [], 'the prelude it lacks');
});

test('a link that names nothing the dashboard holds selects no turn', () => {
  for (const hash of [`#session=${SESSION}&turn=999`, `#session=${SESSION}&tool=toolu_nope`, `#session=${SESSION}&turn=x`, `#session=${SESSION}`]) {
    assert.deepEqual(dashboard({ prompts: 4, hash }).selected, [], hash);
  }
});

test('a second link that names nothing closes the turn the first one opened', () => {
  assert.equal(dashboard({ prompts: 4, hash: `#session=${SESSION}&turn=999`, selectedTurnKey: 'turn-3' }).closed, true);
  assert.equal(dashboard({ prompts: 4, hash: `#session=${SESSION}`, selectedTurnKey: 'turn-3' }).closed, false, 'an address without a target keeps it');
});
