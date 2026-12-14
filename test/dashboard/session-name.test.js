// The name a session goes by in the dashboard (features/sessions/render.js): the name the model gave it, else the start
// of its first prompt, else its folder; a search finds it by any of them. The dashboard's scripts are plain browser
// scripts, so this evaluates the ones the name reads in the page's order.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/format.js', 'features/sessions/render.js',
];
const globals = 'const localStorage = { getItem: () => null }; const navigator = { languages: ["en"] }; const document = {};';
const { sessionName, sessionSearchText, modelNameMarkHtml } = new Function(globals + SCRIPTS.map(source).join('\n') + '\nreturn { sessionName, sessionSearchText, modelNameMarkHtml };')();

const session = fields => ({ id: 'abcdef123456', cwd: '/work/shop', title: 'please fix the <b>login</b> bug', modelName: null, ...fields });

test('the model\'s name comes first, then the first prompt, then the folder', () => {
  assert.equal(sessionName(session({ modelName: 'Fix the login bug' })), 'Fix the login bug');
  assert.equal(sessionName(session()), 'please fix the login bug');
  assert.equal(sessionName(session({ title: null })), 'shop');
});

test('a search finds a session by the model\'s name and by its first prompt', () => {
  const text = sessionSearchText(session({ modelName: 'Login repair' }));
  assert.ok(text.includes('login repair'));
  assert.ok(text.includes('please fix'));
});

test('a name a model made carries ✦, whose tooltip names the model; a name from the prompt carries none', () => {
  const mark = modelNameMarkHtml(session({ modelName: 'Fix login', modelNameBy: 'gemma<b>' }));
  assert.match(mark, /✦/);
  assert.match(mark, /title="Name from the model gemma&lt;b&gt;"/);
  assert.match(mark, /aria-label="Name from the model gemma&lt;b&gt;"/);
  assert.equal(modelNameMarkHtml(session()), '');
});
