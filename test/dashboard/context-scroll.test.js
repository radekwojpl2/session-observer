// The Context view keeps working when it is drawn again with the turn it already scrolled to still selected
// (app/views.js). Run with `node --test test/dashboard/context-scroll.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JSON_GUARDS_JS = path.join(__dirname, '../../server/dashboard/building-blocks/json-guards.js');
const VIEWS_JS = path.join(__dirname, '../../server/dashboard/app/views.js');

test('a second draw with the same turn selected does not scroll or open anything again', () => {
  const opened = [];
  const header = { classList: { contains: name => name === 'shut' }, getBoundingClientRect: () => ({ top: 104 }) };
  const scroller = { scrollTop: 0, scrollHeight: 500, querySelector: () => header, getBoundingClientRect: () => ({ top: 0 }) };
  const context = vm.createContext({
    TEXT: { views: {} }, SETTING_KEYS: {}, storage: { get: (key, fallback) => fallback }, CSS: { escape: text => text },
    ALL_SESSIONS: 'all', state: { selectedTurnKey: 's1:1', sessions: new Map(), scope: 's1' },
    contextView: { sessionId: 's1' }, contextScroll: { sessionId: null }, lastContextClickAt: 0,
    setContextTurnCollapsed: (section, collapsed) => opened.push(collapsed),
    box: { querySelector: () => scroller },
  });
  vm.runInContext(fs.readFileSync(JSON_GUARDS_JS, 'utf8'), context);
  vm.runInContext(fs.readFileSync(VIEWS_JS, 'utf8'), context);
  vm.runInContext('restoreContextScroll(box)', context);
  assert.equal(scroller.scrollTop, 100);
  vm.runInContext('restoreContextScroll(box)', context);
  assert.equal(scroller.scrollTop, 100);
  assert.deepEqual(opened, [false]);
});
