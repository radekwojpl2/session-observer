// Home → Running in Summary: a card per running agent, from what the model already made of its turn. The mode shows only
// with a model on, asks for no picture and no text, and needs no window.
// Run with `node --test test/dashboard/home-summary-cards.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago, HOUR_MS } = require('./home-page.js');

const SUMMARY = { 'so.missionControlMode': 'summary' };
const progress = fields => ({ turn: 3, at: ago(20000), headline: 'Testing the rate limit', task: 'Limit the login route', steps: [{ text: 'Read the route', now: false }, { text: 'Running npm test', now: true }], ...fields });
const result = fields => ({ turn: 3, at: ago(300000), outcome: 'finished', line: 'The cart keeps its items', about: 'It is saved in the browser.', ...fields });
const summed = (id, parts, fields) => homeSession(id, { modelSummary: { model: 'small', progress: null, result: null, turns: [], ...parts }, ...fields });
function openCards(sessions, { on = true, store = { ...SUMMARY }, windows = true, ...options } = {}) {
  const page = openHome(sessions, { store, ...options });
  page.run('answer => { modelConnectionView.answer = answer; }')({ on });
  page.run(`state.canPictureWindows = ${windows}`);
  return page;
}
const modesOf = box => box.querySelectorAll('[data-screen-mode]').map(button => button.textContent + (button.getAttribute('aria-pressed') === 'true' ? '*' : ''));
const textOf = element => element.textContent.replace(/\s+/g, ' ').trim();

test('an agent that works: what it does now, what you asked, the steps, and who said so', () => {
  const box = openCards([summed('one', { progress: progress() }, { busy: true })]).draw();
  const card = box.querySelector('.mc-card');
  assert.equal(card.querySelector('.sum-head').textContent, 'Testing the rate limit');
  assert.match(textOf(card), /Asked: Limit the login route/);
  assert.deepEqual(card.querySelectorAll('.sum-steps li').map(step => [step.getAttribute('class'), step.textContent]), [['done', '✓Read the route'], ['now', '→Running npm test']]);
  assert.match(card.querySelector('.mc-card-note').textContent, /^✦turn 3 · small · 20s ago$/);
  assert.equal(box.querySelector('.sum-now'), null); // the one line of Picture and Text
  assert.match(textOf(box.querySelector('.mc-facts')), /3 turns/);
});

test('a newer progress shows in the same card', () => {
  const page = openCards([summed('one', { progress: progress() }, { busy: true })]);
  const card = page.draw().querySelector('.mc-card');
  page.setSessions([summed('one', { progress: progress({ steps: [{ text: 'Read the route', now: false }, { text: 'Fixed a test', now: true }] }) }, { busy: true })]);
  assert.equal(page.draw().querySelector('.mc-card'), card);
  assert.match(card.textContent, /→Fixed a test/);
});

test('an agent that needs you: the permission and its command stand above the summary', () => {
  const needsYou = [{ kind: 'permission', tool: 'Bash', text: 'npm run db:migrate', since: ago(1000) }];
  const card = openCards([summed('one', { progress: progress() }, { busy: true, needsYou })]).draw().querySelector('.mc-card');
  assert.match(textOf(card), /^Permission to use Bash ?npm run db:migrate ?Testing the rate limit/);
});

test('a turn that ended, also of an idle agent: Finished or Stopped, with the result', () => {
  const cards = openCards([summed('one', { result: result() }), summed('two', { result: result({ outcome: 'stopped', line: 'The run hit an error' }) }, { last: ago(2 * HOUR_MS) })]).draw().querySelectorAll('.mc-card');
  assert.match(textOf(cards[0]), /^Finished: The cart keeps its items ?It is saved in the browser\./);
  assert.match(textOf(cards[1]), /^Stopped: The run hit an error/);
});

test('no summary for this turn: its prompt and last tool call, and it waits for the model; an older result is dimmed', () => {
  const asked = { busy: true, turns: 4, lastPrompt: 'add an RSS feed', promptAt: ago(9000), lastTool: { name: 'Read', arg: 'src/feed.ts', ts: ago(3000) } };
  const card = openCards([summed('one', { result: result() }, asked)]).draw().querySelector('.mc-card');
  assert.match(textOf(card), /^Prompt: add an RSS feed ?Last: Read src\/feed\.ts ?Before this turn ?Finished: The cart keeps its items ?✦waiting for the model/);
  assert.match(textOf(card.querySelector('.mc-older')), /The cart keeps its items/);
  // a tool call of the turn before is not this turn's
  const fresh = openCards([homeSession('one', { ...asked, modelSummary: null, lastTool: { ...asked.lastTool, ts: ago(60000) } })]).draw().querySelector('.mc-card');
  assert.doesNotMatch(fresh.textContent, /Last:/);
});

test('the text of the model is text, not HTML', () => {
  const tag = '<img src=x onerror=alert(1)>';
  const box = openCards([summed('one', { progress: progress({ headline: tag, task: tag, steps: [{ text: tag, now: true }] }) }, { busy: true }), summed('two', { result: result({ line: tag, about: tag }) })]).draw();
  assert.equal(box.querySelector('img'), null);
  assert.equal(box.querySelector('.sum-head').textContent, tag);
});

test('Summary asks for no picture and no text', async () => {
  const page = openCards([summed('one', { result: result() }), homeSession('two')]);
  page.draw();
  await page.run('refreshScreenPictures()');
  await new Promise(setImmediate);
  assert.deepEqual(page.requests.filter(url => /\/(picture|text)/.test(url)), []);
});

test('a click on a card is Focus; without a window there is no Focus, and the card still shows', () => {
  const box = openCards([homeSession('one'), homeSession('linux', { canFocus: false, canPicture: false, agentOpen: false })]).draw();
  const [one, linux] = ['one', 'linux'].map(id => box.querySelector(`.mc-tile[data-item="${id}"] .mc-card`));
  assert.equal(one.dataset.focusSession, 'one');
  assert.ok(one.querySelector('.mc-focus'));
  assert.equal(linux.hasAttribute('data-focus-session'), false);
  assert.equal(linux.querySelector('.mc-focus'), null);
  assert.equal(box.querySelector('.mc-running .hcount').textContent, '2');
});

test('the switch: Summary only with a model on; turned off, pictures show again and the choice is kept', () => {
  const page = openCards([homeSession('one')]);
  assert.deepEqual(modesOf(page.draw()), ['Cards', 'Picture', 'Text', 'Summary*']);
  page.run('modelConnectionView.answer = { on: false }');
  const box = page.draw();
  assert.deepEqual(modesOf(box), ['Cards', 'Picture*', 'Text']);
  assert.ok(box.querySelector('[data-screen-picture="one"]'));
  assert.equal(page.store['so.missionControlMode'], 'summary');
  assert.deepEqual(modesOf(openCards([homeSession('one')], { store: {} }).draw()), ['Cards', 'Picture*', 'Text', 'Summary']);
  assert.deepEqual(modesOf(openHome([homeSession('one')]).draw()), ['Cards', 'Picture*', 'Text']);
});

test('the choice stands when no agent with a window is left, or a filter hides them; the switch stays', () => {
  const noWindow = homeSession('one', { canFocus: false, canPicture: false, agentOpen: false });
  const box = openCards([noWindow], { store: {} }).draw();
  assert.equal(box.querySelector('.mc-card'), null);
  assert.equal(box.querySelector('.mc-running .hcount').textContent, '0 of 1');
  assert.deepEqual(modesOf(box), ['Cards', 'Picture*', 'Text', 'Summary']);
  const page = openCards([homeSession('one')]);
  page.run("state.agent = 'codex'");
  assert.equal(page.draw().querySelector('.mc-running .hcount').textContent, '0 of 1');
  assert.deepEqual(modesOf(page.box), ['Cards', 'Picture', 'Text', 'Summary*']);
});

test('opening Settings → Model… changes nothing in Running while its answer is on the way', () => {
  const page = openCards([homeSession('one')], { on: false });
  page.document.getElementById('modelSettings').showModal = () => {};
  page.draw();
  page.run('openModelDialog()');
  assert.deepEqual(modesOf(page.draw()), ['Cards', 'Picture*', 'Text']);
});

test('a session another agent started waits for no summary: the model makes none', () => {
  const card = openCards([homeSession('one', { parent: { id: 'gone', agent: 'claude' }, lastPrompt: 'review it' })]).draw().querySelector('.mc-card');
  assert.match(card.textContent, /review it/);
  assert.equal(card.querySelector('.mc-card-note'), null);
});

test('a turn that went quiet without an end: no step is under way', () => {
  const card = openCards([summed('one', { progress: progress() }, { busy: true, last: ago(2 * HOUR_MS) })]).draw().querySelector('.mc-card');
  assert.deepEqual(card.querySelectorAll('.sum-steps li').map(step => step.textContent), ['✓Read the route', '·Running npm test']);
  assert.equal(card.querySelector('.live'), null);
});

test('where no window can be pictured, a model that is on shows Summary at once; with it off, Cards', () => {
  const noWindow = homeSession('one', { canFocus: false, canPicture: false, agentOpen: false });
  for (const options of [{ store: {}, windows: false }, { store: {}, host: 'desk.example' }]) {
    const sessions = [options.host ? homeSession('one') : noWindow];
    const box = openCards(sessions, options).draw();
    assert.ok(box.querySelector('.mc-card'));
    assert.equal(box.querySelector('.mc-card .mc-focus'), null);
    assert.deepEqual(modesOf(box), []);
    assert.equal(openCards(sessions, { ...options, on: false }).draw().querySelectorAll('.ac').length, 1);
  }
});
