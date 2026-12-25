'use strict';
// Session Observer dashboard — Filters, the controls: search, tool group, only problems, range, event-type chips.
const SEARCH_DELAY_MS = 150;

const refilter = () => scheduleRender('mid', 'detail', 'sessions', 'cats', 'map');


// the agent filter changes which events All activity loads, and which sessions the list shows
/** @param {string} agent */
function setAgentFilter(agent) {
  state.agent = agent;
  elementById('agent').value = agent;
  storage.set(SETTING_KEYS.agent, agent);
  scheduleRender('sessions', 'cats');
  void loadScope();
}

// the project filter, as the agent filter: it changes which events All activity loads, and which sessions show
/** @param {string} project */
function setProjectFilter(project) {
  state.project = project;
  elementById('project').value = project;
  storage.set(SETTING_KEYS.project, project);
  scheduleRender('sessions', 'cats');
  void loadScope();
}

function initFilterControls() {
  elementById('station').innerHTML = `<option value="">${escapeHtml(TEXT.allGroups)}</option>`
    + TOOL_GROUPS.map(group => `<option value="${group.id}">${escapeHtml(group.label)}</option>`).join('');
  state.rangeMs = setSelectValue('range', state.rangeMs, DEFAULT_RANGE_MS);
  state.agent = setSelectValue('agent', state.agent, '');
  state.sessionOrder = setSelectValue('sessionOrder', state.sessionOrder, 'started');
  const order = elementById('sessionOrder'), search = elementById('q'), group = elementById('station'), problems = elementById('problems');
  const agent = elementById('agent'), project = elementById('project'), range = elementById('range');
  order.onchange = () => {
    state.sessionOrder = order.value;
    storage.set(SETTING_KEYS.sessionOrder, state.sessionOrder);
    scheduleRender('sessions');
  };

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let searchTimer;
  search.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.searchText = search.value.trim().toLowerCase(); refilter(); }, SEARCH_DELAY_MS);
  };
  group.onchange = () => { state.group = group.value; refilter(); };
  problems.onchange = () => { state.onlyProblems = problems.checked; refilter(); };
  agent.onchange = () => { setAgentFilter(agent.value); };
  project.onchange = () => { setProjectFilter(project.value); };
  elementById('clearFilters').onclick = () => {
    if (state.agent) setAgentFilter('');
    if (state.project) setProjectFilter('');
    state.searchText = state.group = state.category = '';
    state.onlyProblems = false;
    search.value = '';
    group.value = '';
    problems.checked = false;
    refilter();
  };
  range.onchange = () => {
    state.rangeMs = Number(range.value);
    storage.set(SETTING_KEYS.range, String(state.rangeMs));
    void loadScope();
  };
  elementById('cats').onclick = event => {
    const chip = closestTo(event, '[data-cat]');
    if (!chip) return;
    state.category = state.category === chip.dataset.cat ? '' : dataOf(chip, 'cat');
    refilter();
  };
}
