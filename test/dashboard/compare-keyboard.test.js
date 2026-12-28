// Compare from the keyboard: the page's own scripts over the small DOM of home-page.js. A key does what a click does,
// and the focus stays on the control (or goes to the one next to it) when the view is drawn again.
// Run with `node --test test/dashboard/compare-keyboard.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession } = require('./home-page.js');

// two sessions side by side, each with one turn of two steps
function openCompare(tab = 'steps') {
  const page = openHome([homeSession('one'), homeSession('two')]);
  page.run(`
    for (const id of ['one', 'two']) {
      const event = (seq, name, data = {}) => ({ event: name, seq, session_id: id, ts: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(), data });
      const events = [event(1, 'UserPromptSubmit', { prompt: 'go' }),
        event(2, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'ls' } }),
        event(3, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'pwd' } }), event(4, 'Stop')];
      compareData.set(id, { events, measure: measureSessionEvents(events, '') });
    }
    initCompareControls();
    setCompareIds(['one', 'two']);
    setCompareTab('${tab}');
    state.view = 'compare';`);
  const box = page.draw();
  const press = (key, more = {}) => {
    const event = { key, target: page.document.activeElement, prevented: false, preventDefault() { event.prevented = true; }, ...more };
    for (const { type, listener } of box.listeners) if (type === 'keydown') listener(event);
    page.draw();
    return event.prevented;
  };
  const click = () => {
    for (const { type, listener } of box.listeners) if (type === 'click') listener({ target: page.document.activeElement });
    page.draw();
  };
  const focused = () => page.document.activeElement.getAttribute('data-focus-key');
  const focus = key => box.querySelector(`[data-focus-key="${key}"]`).focus();
  return { page, box, press, click, focused, focus };
}

test('Space and Enter open a turn, and the focus stays in its column', () => {
  const { page, press, focus, focused } = openCompare();
  focus('turn:0:1');
  assert.equal(press(' '), true, 'Space does not scroll the page');
  assert.equal(page.run('compareOpenTurns.has(0)'), true);
  assert.equal(focused(), 'turn:0:1');
  press(' ', { repeat: true });
  assert.equal(page.run('compareOpenTurns.has(0)'), true, 'a key held down presses once');
  press('Enter');
  assert.equal(page.run('compareOpenTurns.has(0)'), false);
});

test('Space opens a step, and Escape closes it with the focus back on the step', () => {
  const { page, box, press, focus, focused } = openCompare();
  focus('turn:0:1');
  press(' ');
  focus('step:two:3');
  press(' ');
  assert.equal(page.run('compareDrill.seq'), 3);
  assert.equal(focused(), 'step:two:3');
  box.querySelector('[data-compare-drill-close]').focus();
  press('Escape');
  assert.equal(page.run('compareDrill'), null);
  assert.equal(focused(), 'step:two:3');
});

test('the arrows change the tab, and only the one shown is reached with Tab', () => {
  const { page, box, press } = openCompare('summary');
  box.querySelector('[data-compare-tab="summary"]').focus();
  press('ArrowRight');
  assert.equal(page.run('compareTab'), 'answers');
  assert.equal(page.document.activeElement.getAttribute('data-compare-tab'), 'answers');
  press('End');
  assert.equal(page.run('compareTab'), 'steps');
  press('ArrowRight');
  assert.equal(page.run('compareTab'), 'summary');
  press('ArrowLeft');
  assert.equal(page.run('compareTab'), 'steps');
  assert.deepEqual(box.querySelectorAll('[data-compare-tab]').map(tab => tab.getAttribute('tabindex')), ['-1', '-1', '0']);
});

test('a button that goes away once used leaves the focus on a control beside it', () => {
  const { page, focus, focused, click } = openCompare();
  focus('open-all');
  click();
  assert.equal(focused(), 'open-all', 'it stays, to close them all');
  focus('baseline:two');
  click();
  assert.equal(page.run('compareIds[0]'), 'two');
  assert.equal(focused(), 'open:two');
  focus('remove:two');
  click();
  assert.equal(focused(), 'open:one');
});
