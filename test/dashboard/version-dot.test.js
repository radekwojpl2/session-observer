'use strict';
// The dot on the version number after an update with new features (server/dashboard/features/updates, app/header.js),
// run in a sandbox: which versions get it, which release notes it opens, and that it goes once they are opened.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '../../server/dashboard', file), 'utf8');

// a dashboard of this version, in a browser that keeps `stored` (its localStorage)
function open(version, stored) {
  const classes = new Set(), attributes = new Map(), listeners = {}, timers = [];
  const label = {
    textContent: '', href: '', title: '',
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: name => classes.has(name) },
    setAttribute: (name, value) => attributes.set(name, value), removeAttribute: name => attributes.delete(name),
    addEventListener: (name, listener) => { listeners[name] = listener; },
  };
  const context = vm.createContext({
    document: { title: '' }, elementById: () => label, setInterval() {}, setTimeout: callback => timers.push(callback),
    TEXT: { verTitle: 'Version.', releaseNotes: 'Click.', whatsNew: v => `What's new in ${v}` },
    SETTING_KEYS: { versionSeen: 'seen' }, storage: { get: key => stored.get(key), set: (key, value) => stored.set(key, value) },
  });
  for (const file of ['app/header.js', 'features/updates/model.js', 'features/updates/controls.js']) vm.runInContext(read(file), context, { filename: file });
  context.initUpdateControls();
  context.renderVersion(version);
  return {
    label, hasDot: () => classes.has('is-new'), name: () => attributes.get('aria-label'), notes: () => label.href.split('/').pop(),
    // click(): the address the browser follows is the one the link has once the handlers have run
    click(type = 'click', button = 0) {
      listeners[type]({ button });
      const followed = label.href.split('/').pop();
      for (const timer of timers.splice(0)) timer();
      return followed;
    },
  };
}
const seen = version => new Map(version ? [['seen', version]] : []);

test('an update with new features: a dot, and its words in the tooltip and the accessible name', () => {
  for (const [from, to] of [['0.35.0', '0.36.0'], ['0.9.3', '0.10.0'], ['0.36.2', '1.0.0']]) {
    const page = open(to, seen(from));
    assert.equal(page.hasDot(), true, `${from} → ${to}`);
    assert.equal(page.label.title, `What's new in ${to}`);
    assert.equal(page.name(), `What's new in ${to}`);
    assert.equal(page.notes(), `v${to}`);
  }
});

test('a click opens the notes and removes the dot, also at the next load', () => {
  const stored = seen('0.35.0'), page = open('0.36.0', stored);
  assert.equal(page.click(), 'v0.36.0');
  assert.equal(page.hasDot(), false);
  assert.equal(page.name(), undefined);
  assert.equal(page.label.title, 'Version. Click.');
  assert.equal(open('0.36.0', stored).hasDot(), false);
});

test('the dot stays until the click', () => {
  const stored = seen('0.35.0');
  open('0.36.0', stored);
  assert.equal(open('0.36.0', stored).hasDot(), true);
});

test('an update past the feature release opens the notes of the feature release, then its own', () => {
  const page = open('0.36.1', seen('0.35.0'));
  assert.equal(page.label.textContent, '0.36.1');
  assert.equal(page.click(), 'v0.36.0');
  assert.equal(page.notes(), 'v0.36.1');
});

test('a middle click removes the dot too; a right click does not', () => {
  const page = open('0.36.0', seen('0.35.0'));
  page.click('auxclick', 2);
  assert.equal(page.hasDot(), true);
  page.click('auxclick', 1);
  assert.equal(page.hasDot(), false);
});

test('no dot: only fixes, an older version, a dev build', () => {
  for (const [from, to] of [['0.36.0', '0.36.1'], ['0.36.0', '0.35.0'], ['1.0.0', '0.99.0'], ['0.35.0', '0.36.0-dev.4']]) {
    const stored = seen(from), page = open(to, stored);
    assert.equal(page.hasDot(), false, `${from} → ${to}`);
    assert.equal(page.notes(), `v${to}`);
    assert.equal(stored.get('seen'), from, 'nothing is stored');
  }
});

test('no version seen yet: a release is stored with no dot, a dev build stores nothing', () => {
  const stored = seen(null);
  assert.equal(open('0.36.0-dev.4', stored).hasDot(), false);
  assert.equal(stored.size, 0);
  assert.equal(open('0.36.0', stored).hasDot(), false);
  assert.equal(stored.get('seen'), '0.36.0');
  assert.equal(open('0.37.0', stored).hasDot(), true);
});
