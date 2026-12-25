// The element an event happened on, as the controls ask for it (server/dashboard/building-blocks/dom.js).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { openHome } = require('./home-page');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', 'building-blocks', 'dom.js'), 'utf8');
class Element {
  constructor(found = {}) { this.found = found; this.dataset = {}; }
  closest(selector) { return this.found[selector] ?? null; }
}
class HTMLElement extends Element {}
class HTMLButtonElement extends HTMLElement {}
class HTMLInputElement extends HTMLElement {}
const { targetOf, closestTo, closestOfKind, dataOf } = vm.compileFunction(`${SOURCE}\nreturn { targetOf, closestTo, closestOfKind, dataOf };`, ['Element', 'HTMLInputElement'])(Element, HTMLInputElement);

test('the closest element that matches, or null', () => {
  const button = new HTMLButtonElement(), event = { target: new HTMLElement({ '[data-pin]': button }) };
  assert.equal(closestTo(event, '[data-pin]'), button);
  assert.equal(closestTo(event, '[data-other]'), null);
});

test('an event with no element as its target gives null', () => {
  for (const target of [null, {}, { closest: () => 'never asked' }]) {
    assert.equal(targetOf({ target }, Element), null);
    assert.equal(closestTo({ target }, '[data-pin]'), null);
    assert.equal(closestOfKind({ target }, '[data-pin]', HTMLButtonElement), null);
  }
});

test('an element of another kind than asked for gives null', () => {
  const event = { target: new HTMLElement({ button: new HTMLButtonElement(), div: new HTMLElement() }) };
  assert.ok(closestOfKind(event, 'button', HTMLButtonElement));
  assert.equal(closestOfKind(event, 'div', HTMLButtonElement), null);
});

test('a data- attribute, or empty text without it', () => {
  const row = new HTMLElement();
  row.dataset.id = 's1';
  assert.equal(dataOf(row, 'id'), 's1');
  assert.equal(dataOf(row, 'key'), '');
});

// a summary card of Mission control is a div with data-focus-session, not a button
test('the window of a session is focused from a card as from a button, once at a time', async () => {
  const page = openHome([]);
  page.run("var card = document.createElement('div'); card.dataset.focusSession = 's1'");
  page.requests.length = 0;
  const first = page.run('focusSessionWindow(card)');
  await page.run('focusSessionWindow(card)');
  await first;
  assert.deepEqual([...page.requests], ['/api/sessions/s1/focus']);
  await page.run('focusSessionWindow(card)');
  assert.equal(page.requests.length, 2, 'and again when that one ended');
});
