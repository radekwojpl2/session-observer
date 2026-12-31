// Compare for the tests of what it reads from the server (features/compare/sources): the page of home-page.js with
// sessions in Compare, and the server's answers given by the test.
'use strict';
const { openHome } = require('./home-page.js');

// answers: { '<method> <path>': { <session id>: its answer, or an Error } }; a request with none stays open. They can
// change after. asked: the requests sent, as '<method> <path> <session id>'
async function openCompare(sessions, answers, { tab = 'summary' } = {}) {
  const page = openHome(sessions), ids = sessions.map(session => session.id), asked = [];
  page.document.answerOf = (route, params) => {
    const id = params.session ?? params.id, answer = answers[route]?.[id];
    asked.push(`${route} ${id}`);
    if (answer === undefined) return new Promise(() => {});
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(typeof answer === 'function' ? answer(params) : answer);
  };
  page.run(`
    answerOrThrow = (route, params) => document.answerOf(route, params);
    requestCompareLoad = () => {};
    initCompareControls();
    setCompareIds(${JSON.stringify(ids)});
    setCompareTab('${tab}');
    setView = id => { state.view = id; }; // (they draw the rest of the page)
    selectScope = async id => { state.scope = id; };
    state.view = 'compare';`);
  const settle = async () => { for (let turn = 0; turn < 8; turn++) await new Promise(setImmediate); page.draw(); };
  page.draw();
  await settle();
  const click = async selector => {
    const target = page.box.querySelector(selector);
    target.focus();
    for (const { type, listener } of page.box.listeners) if (type === 'click') listener({ target, detail: 1 });
    page.draw(); // (what it shows is asked for as it is drawn)
    await settle();
  };
  // the cells of the row with this label, or null
  const cells = label => {
    const at = page.box.querySelectorAll('.cmp-l').find(cell => cell.textContent === label);
    if (!at) return null;
    const all = at.parentNode.childNodes, start = all.indexOf(at) + 1;
    return all.slice(start, start + ids.length);
  };
  const row = label => cells(label)?.map(cell => cell.textContent.trim()) ?? null;
  // each session's events, with this first prompt: the sessions are measured, and the same prompt is the same task
  const measure = prompts => page.run(`${JSON.stringify(prompts)}.forEach((prompt, index) => {
    const id = compareIds[index], events = [{ event: 'UserPromptSubmit', seq: 1, session_id: id, ts: '2026-01-01T00:00:00.000Z', data: { prompt } }];
    compareData.set(id, { events, measure: measureSessionEvents(events, '') });
  });`);
  return { page, asked, settle, click, cells, row, measure };
}

module.exports = { openCompare };
