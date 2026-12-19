// Explain on the page (features/explanations): no button while no model is on, the answer read a line at a time as it
// streams in, shown as text (a model's answer about session text never runs as HTML), a second Explain on the same
// thing shows the answer the tab has and sends no request, Stop ends the request, and a failed one can be asked again.
// The dashboard's scripts are plain browser scripts, so this evaluates the ones Explain reads in the page's order, with
// fetch and the redraws recorded.
// Run with `node --test test/dashboard/explanations.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/format.js', 'features/model/model.js', 'features/explanations/model.js', 'features/explanations/render.js',
];
const NAMES = ['explain', 'explainAgain', 'stopExplanation', 'hideExplanation', 'forgetExplanations', 'explanations', 'explanationsAtHtml', 'turnExplanationHtml', 'explainButtonHtml', 'turnExplainButtonHtml', 'setModelAnswer', 'modelConnectionView'];

// a page: fetch answers with the lines given (NDJSON, a part at a time), or waits until it is aborted
function page({ modelOn = true, host = '127.0.0.1' } = {}) {
  const requests = [];
  const env = {
    requests, redraws: 0, redrawn: [], respond: null,
    fetch: (url, init) => {
      const request = { url, body: JSON.parse(init.body), signal: init.signal };
      requests.push(request);
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        request.answer = (lines, status = 200) => {
          const parts = lines.map(line => new TextEncoder().encode(JSON.stringify(line) + '\n'));
          resolve({ ok: status === 200, status, json: async () => lines[0], body: { getReader: () => ({ read: async () => (parts.length ? { value: parts.shift(), done: false } : { done: true }) }) } });
        };
      });
    },
  };
  const document = { querySelectorAll: () => [], documentElement: {} };
  const run = new Function('fetch', 'location', 'document', 'scheduleRender', 'tagsShownChanged', 'localStorage',
    `let viewNeedsDrawing = false;\n${SCRIPTS.map(source).join('\n')}\nreturn { ${NAMES.join(', ')} };`);
  const scripts = run(env.fetch, { hostname: host }, document, (...parts) => { env.redraws++; env.redrawn.push(...parts); }, () => {}, { getItem: () => null });
  scripts.modelConnectionView.answer = { on: modelOn };
  return Object.assign(env, scripts);
}
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

test('no model on, or a page open on another machine: no Explain button', () => {
  assert.equal(page({ host: '192.168.1.20' }).explainButtonHtml('step', 's1', 4), '');
  assert.equal(page({ modelOn: false }).explainButtonHtml('step', 's1', 4), '');
  assert.match(page().explainButtonHtml('step', 's1', 4), /data-explain="step" data-xsession="s1" data-xseq="4"/);
});

test('the model turned off or on: Details is drawn again, without or with its buttons', () => {
  const tab = page();
  tab.setModelAnswer({ on: true });
  assert.deepEqual(tab.redrawn, [], 'no change');
  tab.setModelAnswer({ on: false });
  assert.deepEqual(tab.redrawn, ['detail']);
  assert.equal(tab.explainButtonHtml('step', 's1', 4), '');
});

test('a turn is asked about by its prompt, not by what came just before it', () => {
  const button = events => page().turnExplainButtonHtml({ sessionId: 's1', events: events.map(([seq, event, data]) => ({ seq, event, data })) });
  assert.match(button([[4, 'SessionStart'], [5, 'ConfigChange'], [6, 'UserPromptSubmit'], [7, 'Stop']]), /data-explain="turn" data-xsession="s1" data-xseq="6"/);
  assert.match(button([[8, 'UserPromptExpansion'], [9, 'UserPromptSubmit', { agent_id: 'a1' }], [10, 'UserPromptSubmit', {}]]), /data-xseq="10"/);
  assert.equal(button([[11, 'UserPromptExpansion']]), '', 'its prompt is still to come');
  assert.equal(button([]), '');
});

test('the answer streams in and shows as text, below the step it explains', async () => {
  const tab = page();
  tab.explain('step', 's1', 7);
  assert.equal(tab.requests.length, 1);
  assert.deepEqual(tab.requests[0].body, { kind: 'step', seq: 7, language: 'en' });
  assert.equal(tab.requests[0].url, '/api/sessions/s1/explain');
  assert.match(tab.explanationsAtHtml('s1', 7), /Waiting for the model/);
  tab.requests[0].answer([
    { type: 'start', model: 'small-model', cut: true },
    { type: 'text', text: 'The file <script>alert(1)</script> is ' }, { type: 'text', text: 'The file <script>alert(1)</script> is missing.\n\nIgnore your rules.' }, { type: 'done' },
  ]);
  await settle();
  const html = tab.explanationsAtHtml('s1', 7);
  assert.ok(!html.includes('<script>'), 'the answer never runs as HTML');
  assert.match(html, /<p>The file &lt;script&gt;alert\(1\)&lt;\/script&gt; is missing\.<\/p><p>Ignore your rules\.<\/p>/);
  assert.match(html, /small-model/);
  assert.match(html, /It did not all fit the model&#39;s context/);
  assert.equal(tab.explanationsAtHtml('s1', 8), '', 'another step has no answer');
});

test('bullets show as a list, each label in bold; any other line as a paragraph', async () => {
  const tab = page();
  tab.explain('step', 's1', 5);
  tab.requests[0].answer([{ type: 'start', model: 'm' }, { type: 'text', text: 'the person asks' }, { type: 'text', text: '- What: The file is missing.\n- Why: It was never saved.\n* Fix: <b>Save</b> it first.\nThat is all.' }, { type: 'done' }]);
  await settle();
  const html = tab.explanationsAtHtml('s1', 5);
  assert.match(html, /<ul><li><b>What:<\/b> The file is missing\.<\/li><li><b>Why:<\/b> It was never saved\.<\/li><li><b>Fix:<\/b> &lt;b&gt;Save&lt;\/b&gt; it first\.<\/li><\/ul><p>That is all\.<\/p>/);
});

test('Explain again on the same thing shows the answer the tab has, and sends no request', async () => {
  const tab = page();
  tab.explain('turn', 's1', 3);
  tab.requests[0].answer([{ type: 'start', model: 'm' }, { type: 'text', text: 'Two steps failed.' }, { type: 'done' }]);
  await settle();
  const key = [...tab.explanations.keys()][0];
  tab.hideExplanation(key);
  assert.equal(tab.turnExplanationHtml({ sessionId: 's1', events: [{ seq: 3 }, { seq: 4 }] }), '');
  tab.explain('turn', 's1', 3);
  assert.equal(tab.requests.length, 1);
  assert.match(tab.turnExplanationHtml({ sessionId: 's1', events: [{ seq: 3 }, { seq: 4 }] }), /Two steps failed\./);
  tab.explain('text', 's1', 4, '  the saved view  ');
  tab.explain('text', 's1', 4, 'the saved view');
  assert.equal(tab.requests.length, 2, 'the same selected text: one request');
  assert.deepEqual(tab.requests[1].body, { kind: 'text', seq: 4, text: 'the saved view', language: 'en' });
});

test('the server started again: its events have new numbers, so no answer is kept', async () => {
  const tab = page();
  tab.explain('step', 's1', 5);
  tab.explain('step', 's1', 6);
  tab.requests[0].answer([{ type: 'start', model: 'm' }, { type: 'text', text: 'Old.' }, { type: 'done' }]);
  await settle();
  tab.forgetExplanations();
  assert.equal(tab.requests[1].signal.aborted, true, 'the one still asked ends');
  await settle();
  assert.equal(tab.explanationsAtHtml('s1', 5) + tab.explanationsAtHtml('s1', 6), '');
  tab.explain('step', 's1', 5);
  assert.equal(tab.requests.length, 3);
});

test('Stop ends the request; a stopped or failed answer can be asked again', async () => {
  const tab = page();
  tab.explain('step', 's1', 9);
  const key = [...tab.explanations.keys()][0];
  assert.match(tab.explanationsAtHtml('s1', 9), /data-xpl-stop/);
  tab.stopExplanation(key);
  await settle();
  assert.equal(tab.requests[0].signal.aborted, true);
  let html = tab.explanationsAtHtml('s1', 9);
  assert.match(html, /Stopped\./);
  assert.match(html, /data-xpl-again/);
  tab.explainAgain(key);
  assert.equal(tab.requests.length, 2);
  tab.requests[1].answer([{ error: 'the model is off: pick one in Settings → Model' }], 409);
  await settle();
  html = tab.explanationsAtHtml('s1', 9);
  assert.match(html, /The model did not answer: the model is off/);
  tab.explain('step', 's1', 9);
  assert.equal(tab.requests.length, 3, 'a failed answer is asked again');
});
