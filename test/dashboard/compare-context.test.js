// What fills the context of each compared session (features/compare/context), and how Compare reads what is not in the
// events (features/compare/sources): the page's own scripts over the small DOM of home-page.js, with the server's answers
// given by the test. Run with `node --test test/dashboard/compare-context.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession } = require('./home-page.js');

const tool = (name, chars) => ({ name, description: 'x'.repeat(chars - name.length - 2), schema: {} }); // (its schema is 2 more)
// a transcript as /api/context sends it, with 1 character per token: the sizes are the tokens
const transcript = (ctx, fields = {}) => ({
  agent: 'claude', window: 200000, measured: { cpt: 1 }, items: [{ kind: 'step', ctx: 5 }, { kind: 'step', ctx }], subagents: {},
  system: 'x'.repeat(1000), tools: [tool('Read', 500)], instructions: [], skills: null, agents: [], mcp: [], deferred: null, ...fields,
});

// Compare over sessions one, two… : contexts gives each one's answer, or an Error
async function openContexts(contexts) {
  const ids = Object.keys(contexts), page = openHome(ids.map(id => homeSession(id)));
  const asked = [];
  Object.assign(page.document, { answers: contexts, asked });
  page.run(`
    answerOrThrow = async (route, params) => {
      if (route !== 'GET /api/context') return new Promise(() => {}); // (read by other parts of Compare)
      document.asked.push(params.session);
      const answer = document.answers[params.session];
      if (answer.message) throw new Error(answer.message);
      return answer;
    };
    requestCompareLoad = () => {};
    initCompareControls();
    setCompareIds(${JSON.stringify(ids)});
    setCompareTab('summary');
    state.view = 'compare';`);
  const settle = async () => { for (let turn = 0; turn < 8; turn++) await new Promise(setImmediate); page.draw(); };
  page.draw();
  await settle();
  const click = async (selector) => {
    const target = page.box.querySelector(selector);
    target.focus();
    for (const { type, listener } of page.box.listeners) if (type === 'click') listener({ target, detail: 1 });
    await settle();
  };
  // a row's cells, as text
  const row = label => {
    const cells = page.box.querySelectorAll('.cmp-l').find(cell => cell.textContent === label);
    if (!cells) return null;
    const all = cells.parentNode.childNodes, at = all.indexOf(cells);
    return all.slice(at + 1, at + 1 + ids.length).map(cell => cell.textContent.trim());
  };
  return { page, asked, settle, click, row };
}

test('each category has the tokens of each session, and the change from A, not marked better or worse', async () => {
  const { page, row } = await openContexts({
    one: transcript(50000, { tools: [tool('mcp__a__b', 2000)] }), two: transcript(70000, { tools: [tool('mcp__a__b', 18000)] }),
  });
  assert.deepEqual(row('MCP tools'), ['2k', '18k+16k']);
  assert.deepEqual(row('Tokens in context'), ['50k / 200k', '70k / 200k+20k']);
  assert.deepEqual(row('Messages'), ['47k', '51k+4k']);
  const changes = page.box.querySelectorAll('.cmp-part .cmp-d');
  assert.ok(changes.length && changes.every(change => !/better|worse/.test(change.getAttribute('class'))));
});

test('each session is measured with its own characters per token', async () => {
  const { row } = await openContexts({ one: transcript(50000), two: transcript(50000, { measured: { cpt: 2 } }) });
  assert.deepEqual(row('System prompt'), ['1k', '500−500']);
});

test('a difference smaller than the estimate is precise is none', async () => {
  const { row } = await openContexts({ one: transcript(50000, { system: 'x'.repeat(5102) }), two: transcript(50000, { system: 'x'.repeat(5098) }) });
  assert.deepEqual(row('System prompt'), ['5.1k', '5.1k=']);
});

test('what a transcript does not have is n/a, and Messages says what is in it', async () => {
  const { row } = await openContexts({ one: transcript(50000), two: transcript(50000, { system: null, tools: null }) });
  assert.deepEqual(row('System prompt'), ['1k', 'n/a']);
  assert.equal(row('Messages')[1], '50k with the system prompt and tools+1.5k');
});

test('a session whose transcript is not here is n/a; one that could not be read says why, and Retry reads it again', async () => {
  const contexts = { one: transcript(50000), two: { error: 'gone', missing: true, transcript: null }, three: { message: 'server busy' } };
  const { page, row, click, asked } = await openContexts(contexts);
  assert.deepEqual(row('Tokens in context'), ['50k / 200k', 'n/a', 'n/a']);
  assert.match(row('What fills it (est.)')[2], /server busy/);
  contexts.three = transcript(60000);
  await click('[data-compare-read-session="three"]');
  assert.deepEqual(asked, ['one', 'two', 'three', 'three']);
  assert.deepEqual(row('Tokens in context'), ['50k / 200k', 'n/a', '60k / 200k+10k']);
  assert.equal(page.box.querySelector('[data-compare-read]'), null);
});

test('it is not read on another tab, nor again when the session goes on: Refresh does that', async () => {
  const contexts = { one: transcript(50000), two: transcript(50000) };
  const { page, row, click, asked, settle } = await openContexts(contexts);
  page.setSessions([homeSession('one'), homeSession('two', { last: new Date(Date.now() + 9000).toISOString() })]);
  await settle();
  assert.equal(asked.length, 2);
  contexts.two = transcript(80000);
  await click('[data-compare-read-session="two"]');
  assert.equal(row('Tokens in context')[1], '80k / 200k+30k');
  page.run("forgetCompareSources(); setCompareTab('steps')");
  await settle();
  assert.equal(asked.length, 3);
});

test('Only differences hides the parts that are the same, and keeps those still being read', async () => {
  const { page, row, settle } = await openContexts({ one: transcript(50000), two: transcript(60000) });
  page.run('setCompareDifferencesOnly(true)');
  await settle();
  assert.equal(row('System prompt'), null);
  assert.deepEqual(row('Messages'), ['48.5k', '58.5k+10k']);
});

test('a value opens the Context view of its session, and Compare comes back to the same place', async () => {
  const { page, click, settle } = await openContexts({ one: transcript(50000), two: transcript(60000) });
  page.run('setView = id => { state.view = id; }; selectScope = async id => { state.scope = id; };'); // (they draw the rest of the page)
  page.box.querySelector('.cmp').scrollTop = 700;
  await click('[data-focus-key="context-contextTokens:two"]');
  assert.equal(page.run('state.view'), 'context');
  assert.equal(page.run('state.scope'), 'two');
  page.run("setView('compare')");
  await settle();
  assert.equal(page.box.querySelector('.cmp').scrollTop, 700);
  assert.equal(page.document.activeElement.getAttribute('data-focus-key'), 'context-contextTokens:two');
});
