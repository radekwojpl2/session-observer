// Home while its sessions change: what did not change stays the same element, so a button under the pointer does not
// flicker and the keyboard focus stays, and what changed still shows (building-blocks/update-html.js, app/views.js).
// Run with `node --test test/dashboard/home-redraw.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago } = require('./home-page.js');

const permission = { kind: 'permission', tool: 'Bash', text: 'npm test', since: ago(1000) };

test('a session that changed replaces nothing else: the same tiles, Focus buttons and pictures', () => {
  const page = openHome([homeSession('one'), homeSession('two')]);
  const box = page.draw();
  const before = { tile: box.querySelector('.mc-tile'), focus: box.querySelector('.mc-focus'), shot: box.querySelector('.mc-shot'), section: box.querySelector('.mc-running') };
  const image = box.querySelector('[data-screen-picture="one"]');
  image.src = 'blob:one';
  page.setSessions([homeSession('one'), homeSession('two', { busy: true, turns: 4 })]);
  page.draw();
  assert.match(box.querySelector('[data-key="two"]').textContent, /working/);
  // "two" moved to the front, "one" is the element it was, with its picture
  assert.equal(box.querySelectorAll('.mc-tile')[0].getAttribute('data-key'), 'two');
  assert.equal(box.querySelectorAll('.mc-tile')[1], before.tile);
  assert.equal(box.querySelectorAll('.mc-focus')[1], before.focus);
  assert.equal(box.querySelectorAll('.mc-shot')[1], before.shot);
  assert.equal(box.querySelector('.mc-running'), before.section);
  assert.equal(box.querySelector('[data-screen-picture="one"]'), image);
  assert.equal(image.getAttribute('src'), 'blob:one');
});

test('a tile keeps its window when a line above it goes, and when the tile before it goes', () => {
  const summed = { modelSummary: { model: 'small', result: { turn: 3, at: ago(1000), outcome: 'finished', line: 'Fixed the cart', about: '' }, progress: null, turns: [] } };
  const page = openHome([homeSession('one', { busy: true }), homeSession('two', summed)]);
  const box = page.draw();
  const shot = box.querySelector('.mc-shot[data-focus-session="two"]');
  assert.match(box.querySelector('[data-key="two"]').textContent, /Fixed the cart/);
  page.setSessions([homeSession('two')]);
  page.draw();
  assert.doesNotMatch(box.textContent, /Fixed the cart/);
  assert.equal(box.querySelector('.mc-shot'), shot);
});

test('the keyboard focus and the scroll stay through a redraw', () => {
  const page = openHome([homeSession('one'), homeSession('two')]);
  const box = page.draw();
  const button = box.querySelector('.mc-shot[data-focus-session="one"]');
  button.focus();
  box.querySelector('.home').scrollTop = 120;
  page.setSessions([homeSession('one', { turns: 9 }), homeSession('two', { needsYou: [permission] }), homeSession('three')]);
  page.draw();
  assert.equal(page.document.activeElement, button);
  assert.equal(box.querySelector('.home').scrollTop, 120);
});

test('a session that came, went or waits shows so, and the page is the one a fresh draw makes', () => {
  const page = openHome([homeSession('one'), homeSession('two'), homeSession('three', { pinned: true })]);
  const box = page.draw();
  const next = [homeSession('two', { needsYou: [permission], failures: 2 }), homeSession('four', { cwd: 'D:\\git\\api' }), homeSession('three', { ended: true, canPicture: false, pinned: true })];
  page.setSessions(next);
  page.draw();
  assert.equal(box.querySelector('[data-key="one"]'), null);
  assert.match(box.querySelector('.hneeds').textContent, /npm test/);
  const fresh = openHome(next).draw();
  const outline = node => node.elements.map(element => [element.nodeName, element.classList().join('.'), element.getAttribute('data-key'), element.childNodes.length].join(' '));
  assert.deepEqual(outline(box), outline(fresh));
  assert.equal(box.textContent.replace(/\s+/g, ' '), fresh.textContent.replace(/\s+/g, ' '));
});
