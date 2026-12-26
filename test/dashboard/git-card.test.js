// The Git card of a session's Overview (features/git/render.js): its commits and PRs, each row opening the turn that
// made it, and no card for a session with no git work. The dashboard's scripts are plain browser scripts, so this
// evaluates the ones the card reads in the page's order.
// Run with `node --test test/dashboard/git-card.test.js`.
'use strict';
const vm = require('vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/json-guards.js', 'building-blocks/icons.js', 'building-blocks/format.js', 'building-blocks/tech-badges.js',
  'features/overview/render/page.js', 'features/overview/render/lists.js', 'features/linked/model.js', 'features/git/render.js',
];
// the surrounding page: the dashboard holds the turn of the events 11 and 20, not that of 15
const PAGE = "const location = { pathname: '/' }, turnBySeq = new Map([[11, { key: 's1:9' }], [20, { key: 's1:9' }]]);\n";
const { gitCardHtml } = vm.compileFunction(PAGE + SCRIPTS.map(source).join('\n') + '\nreturn { gitCardHtml };')();

const commit = (sha, subject, branch, seq) => ({ sha, subject, branch, time: '2026-12-13T10:00:00.000Z', folder: '/w', seq });

test('no commits and no PRs: no card', () => {
  assert.equal(gitCardHtml({ git: null }), '');
  assert.equal(gitCardHtml({ git: { commits: [], prs: [] } }), '');
});

test('commits, newest first, with their short sha, subject and branch, each opening its turn', () => {
  const html = gitCardHtml({ git: { commits: [commit('a'.repeat(40), 'fix: x', 'main', 11), commit('b'.repeat(40), 'fix: <y>', null, 15)], prs: [] } });
  assert.match(html, />Git</);
  assert.match(html, /2 commits/);
  assert.ok(html.indexOf('bbbbbbb') < html.indexOf('aaaaaaa'));
  assert.match(html, /data-seq="11"[^]*aaaaaaa<\/span> fix: x/);
  assert.match(html, /fix: &lt;y&gt;/);
  assert.match(html, /no branch/);
});

test('a PR: its number links to it, and the row opens the turn that first named it', () => {
  const html = gitCardHtml({ git: { commits: [], prs: [{ number: 208, repo: 'o/r', url: 'https://github.com/o/r/pull/208', seq: 20 }] } });
  assert.match(html, /1 PR\b/);
  assert.match(html, /data-seq="20"/);
  assert.match(html, /<a class="mono" href="https:\/\/github.com\/o\/r\/pull\/208" target="_blank" rel="noopener noreferrer">#208<\/a>/);
  assert.doesNotMatch(html, /class="b"/); // no state: just the PR
});

test('a row is a link to its turn in the Overview; one whose turn the dashboard does not hold is not', () => {
  const html = gitCardHtml({ git: { commits: [commit('a'.repeat(40), 'fix: x', 'main', 11), commit('b'.repeat(40), 'fix: y', 'main', 15)], prs: [{ number: 208, repo: 'o/r', url: 'https://github.com/o/r/pull/208', seq: 20 }] } });
  assert.match(html, /<a class="vrow" href="[^"]*layout=overview#session=s1" data-address-turn="s1:9" data-address-view="overview" data-address-seq="11" data-seq="11"/);
  assert.match(html, /<div class="vrow" data-seq="15"/);
  assert.match(html, /<a class="d" href="[^"]*" data-address-turn="s1:9"[^>]*>o\/r<\/a>/);
});
