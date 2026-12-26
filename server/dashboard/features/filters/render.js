'use strict';
// Session Observer dashboard — Filters, and the event-type chips at the foot of Details: a chip per category, a click filters.
/** @param {string} category */
const categoryColor = category => (CATEGORY_COLOR[category] === 'err' ? 'var(--err)' : `var(--s-${CATEGORY_COLOR[category]})`);

// whether any filter is set (Range is a window, not a filter)
const filtersActive = () => anyFilterActive() || !!state.agent || !!state.project;

// the project filter: shown with more than one project to choose from (or one picked); its choices are drawn again only
// when they change, so an open list does not shut
/** @type {string | null} */
let projectChoicesKey = null;
function renderProjectFilter() {
  elementById('projectFilter').style.display = seesSeveralProjects() || state.project ? '' : 'none';
  const choices = projectChoices([...state.sessions.values()], state.project);
  const key = [TEXT.allProjects, ...choices.map(choice => choice.value + '\n' + choice.label)].join('\n');
  const select = elementById('project');
  if (key !== projectChoicesKey) {
    projectChoicesKey = key;
    select.innerHTML = `<option value="">${escapeHtml(TEXT.allProjects)}</option>`
      + choices.map(choice => `<option value="${escapeHtml(choice.value)}"${choice.title ? ` title="${escapeHtml(choice.title)}"` : ''}>${escapeHtml(choice.label)}</option>`).join('');
  }
  select.value = state.project;
}

// a chip per event category in the loaded events, with its count and problems; a click filters to it
function renderCategoryChips() {
  /** @type {Record<string, number>} */
  const counts = {}, /** @type {Record<string, number>} */ problems = {};
  for (const event of state.events) {
    counts[event.category] = (counts[event.category] || 0) + 1;
    if (isProblemEvent(event)) problems[event.category] = (problems[event.category] || 0) + 1;
  }
  const chips = Object.entries(CATEGORY_LABELS).filter(([category]) => counts[category]).map(([category, label]) => {
    const problemCount = problems[category] && category !== 'error' ? ` <span class="x">✕${problems[category]}</span>` : '';
    return `<span class="chip click ${state.category === category ? 'sel' : ''}" data-cat="${category}"><i style="background:${categoryColor(category)}"></i>${label} <b>${counts[category]}</b>${problemCount}</span>`;
  });
  elementById('cats').innerHTML = `<span class="ttl">${iconSvg('core')} ${escapeHtml(TEXT.eventTypes)}</span>` + chips.join('');
  elementById('clearFilters').disabled = !filtersActive(); // Reset filters has nothing to do
  // the Filters button counts the filters inside it, and the event type picked in Details, so one set shows while the
  // menu is shut or Details is hidden
  const inMenu = [state.group, state.agent, state.project, state.onlyProblems, state.category].filter(Boolean).length;
  Object.assign(elementById('filterCount'), { hidden: !inMenu, textContent: inMenu || '' });
}
