'use strict';
// A view with nothing to show (viewMessageHtml, building-blocks/dom.js) keeps its header, and says what and where.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession } = require('./home-page.js');

test('Changes of a folder that is gone says so under the session\'s name, with the folder', () => {
  const page = openHome([homeSession('one', { cwd: '/tmp/a<b' })]);
  page.document.getElementById('alt').innerHTML = page.run("state.scope = 'one'; changesBodyHtml('one', { commits: [], notCommitted: { state: 'gone' } })");
  const box = page.document.getElementById('alt');
  assert.equal(box.querySelector('.vhead-title').textContent, 'one');
  assert.equal(box.querySelector('.vempty').textContent, 'the folder is gone/tmp/a<b');
});

test('a section of Left behind with nothing in it is one line; one with something, or still read, is not', () => {
  const page = openHome([]);
  assert.match(page.run("leftSectionHtml('a', 'A', '', noneHtml('nothing'))"), /left-section quiet/);
  assert.ok(!page.run("leftSectionHtml('a', 'A', '1', noneHtml('nothing') + '<button></button>')").includes('quiet'));
});
