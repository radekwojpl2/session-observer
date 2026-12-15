'use strict';
// scripts/contributors.js: the Thanks section of the README thanks people, not bots or the owner, and changes nothing
// else in the README.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { START, END, peopleOf, sectionHtml, withSection } = require('../../scripts/contributors');

const user = (login, extra = {}) => ({ login, type: 'User', html_url: `https://github.com/${login}`, avatar_url: `https://avatars.githubusercontent.com/u/1?v=4`, ...extra });

test('bots and the owner are not thanked; a person without a name shows the login', () => {
  const people = peopleOf([
    user('Owner'), user('ada', { name: 'Ada Lovelace' }), user('dependabot[bot]', { type: 'Bot' }), user('qodana-cloud[bot]'), user('grace'),
  ], 'owner');
  assert.deepEqual(people.map(person => [person.login, person.name]), [['ada', 'Ada Lovelace'], ['grace', 'grace']]);
});

test('the section shows each avatar with the name under it, the names escaped', () => {
  const html = sectionHtml(peopleOf([user('ada', { name: 'Ada <b>' })], 'owner'));
  assert.ok(html.startsWith(START) && html.endsWith(END));
  assert.match(html, /<img src="https:\/\/avatars\.githubusercontent\.com\/u\/1\?v=4&amp;s=160" width="80" alt="">/);
  assert.match(html, /<sub><b>Ada &lt;b&gt;<\/b><\/sub>/);
  assert.equal(sectionHtml([]), `${START}\n${END}`);
});

test('only the text between the markers changes, with the README\'s line ends', () => {
  const readme = `# Title\r\n\r\n${START}\r\nold\r\n${END}\r\n\r\n[MIT](LICENSE)\r\n`;
  const after = withSection(readme, sectionHtml(peopleOf([user('ada')], 'owner')));
  assert.ok(after.startsWith('# Title\r\n\r\n' + START) && after.endsWith(END + '\r\n\r\n[MIT](LICENSE)\r\n'));
  assert.ok(!after.includes('old'));
  assert.ok(!/[^\r]\n/.test(after), 'every line ends with CRLF');
  assert.throws(() => withSection('# no section\r\n', ''), /no .* section/);
});

test('README.md has the section', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');
  assert.ok(readme.indexOf(START) >= 0 && readme.indexOf(END) > readme.indexOf(START));
});
