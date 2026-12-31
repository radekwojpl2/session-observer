'use strict';
// Session Observer dashboard — the middle stage: switching between the views, and drawing the one shown.
// The header shows the views in two groups. Across sessions — the session picked on the left changes nothing in them:
//   home     — what waits on you, a live picture of each running agent's window (a click brings it
//              to the front, features/mission-control), and every agent as a tree (project → session → subagents)
//   usage    — what every session cost and used, day by day (features/usage)
//   compare  — up to three sessions side by side: the same task run again, or by different agents
//   limits   — how much of its usage limits each agent used, and when they reset (features/limits)
//   left-behind — what agents left on this machine: programs, worktrees, packages, scratchpads (features/left-behind)
// The session's — they show the session picked on the left, or All activity:
//   overview — stat tiles, charts and lists (#mid, drawn by renderOverview)
//   route    — the current turn as a metro line: every model step and tool call is a stop
//   chat     — the conversation as a messenger: prompts, the agent's replies, tool calls as chips
//   changes  — what one session changed: its commits and the files not committed, as diffs (one session only)
//   context  — one session's whole conversation in full, read from its transcript (one session only)
//   analyze  — prompts that give one session's JSON export to an agent to analyse (one session only)
// The keys 1–9 follow the order of VIEWS (features/shortcuts). Limits and Left behind have a letter, as there are no digits left.
const WORKSPACE_VIEWS = ['home', 'usage', 'limits', 'compare', 'left-behind'];
const SESSION_VIEWS = ['overview', 'route', 'chat', 'changes', 'context', 'analyze'];
const ALWAYS_SHOWN_VIEWS = new Set(['home', 'usage']);
const TOGGLEABLE_VIEWS = new Set(['overview', 'route', 'chat', 'changes', 'context', 'analyze', 'compare', 'limits', 'left-behind']);
const ONE_SESSION_VIEWS = new Set(['changes', 'context', 'analyze']); // with All activity they have nothing to show
const DEFAULT_SESSION_VIEW = 'route';
/** @typedef {{ id: string, label: string }} View */
/** @type {View[]} */
const VIEWS = ['home', 'usage', 'compare', ...SESSION_VIEWS, 'limits', 'left-behind'].map(id => ({ id, label: /** @type {Record<string, string>} */ (TEXT.views)[id] }));
/** @type {Record<string, string>} */
const VIEW_LETTERS = { limits: 'm', 'left-behind': 'b' };
/** @type {(view: View, index: number) => string} */
const viewKey = (view, index) => VIEW_LETTERS[view.id] || String(index + 1); // index: among the views shown; those with a letter come last
const hiddenViews = new Set(savedList(SETTING_KEYS.hiddenViews, isString).filter(id => TOGGLEABLE_VIEWS.has(id)));
/** @type {(id: string) => boolean} */
function isViewShown(id) { return VIEWS.some(view => view.id === id) && !hiddenViews.has(id); }
/** @type {(key: string) => View | undefined} */
const viewWithKey = key => visibleViews().find((view, index) => viewKey(view, index) === key);
function visibleViews() { return VIEWS.filter(view => !hiddenViews.has(view.id)); }
function firstVisibleSessionView(sessionId = state.scope) {
const oneSession = sessionId !== ALL_SESSIONS || state.sessions.size === 1;
return SESSION_VIEWS.find(id => !hiddenViews.has(id) && (!ONE_SESSION_VIEWS.has(id) || oneSession)) || null;
}
const VIEWS_WITHOUT_DETAILS = new Set(['home', 'changes', 'analyze', 'compare', 'usage', 'limits', 'left-behind']); // they use the Details panel's room themselves
const VIEW_REDRAW_MS = 250;
let lastViewDrawAt = 0;
let lastViewHtml = '';
/** @type {string | null} */
let contextTurnShown = null; // the selected turn the Context view last scrolled to
// the session view used last: picking a session on the left from a view across sessions opens it
/** @type {string} */
let lastSessionView = SESSION_VIEWS.includes(storage.get(SETTING_KEYS.sessionView, '')) ? storage.get(SETTING_KEYS.sessionView, '') : DEFAULT_SESSION_VIEW;

/** @type {(id: string) => boolean} */
const isWorkspaceView = id => WORKSPACE_VIEWS.includes(id);
// the session the session views show, if one: the selected one, or the only one there is (Changes, Context and Analyze)
const hasOneSession = () => state.scope !== ALL_SESSIONS || state.sessions.size === 1;
// a view the header offers now: Changes, Context and Analyze only with one session
/** @type {(id: string) => boolean} */
const isViewAvailable = id => !ONE_SESSION_VIEWS.has(id) || hasOneSession();

// what the session views show: the selected session's name, or All activity
function viewScopeLabel() {
  const session = state.scope !== ALL_SESSIONS && state.sessions.get(state.scope);
  return session ? sessionName(session) : TEXT.allActivity;
}

/** @type {(view: View, shownViews: View[]) => string} */
function viewTabHtml(view, shownViews) {
  const index = shownViews.indexOf(view), current = view.id === state.view, available = isViewAvailable(view.id);
  // each tab's tooltip names its key (features/shortcuts); a tab with nothing to show says why
  const title = available ? `${view.label} (${viewKey(view, index)})` : TEXT.viewGroups.needsSession;
  return `<button type="button"${current ? ' aria-current="page"' : ''} data-layout="${view.id}" class="${current ? 'cur' : ''}"${available ? '' : ' aria-disabled="true"'} title="${escapeHtml(title)}" aria-keyshortcuts="${viewKey(view, index)}">${view.label}</button>`;
}

// a view across sessions as a place at the top of the sessions list: its icon, name and key
/** @type {(view: View, shownViews: View[]) => string} */
function placeHtml(view, shownViews) {
  const index = shownViews.indexOf(view), current = view.id === state.view;
  // Home counts the sessions that wait on you
  const waiting = view.id === 'home' && typeof sessionsNeedingYou === 'function' && state.sessions ? sessionsNeedingYou([...state.sessions.values()]).length : 0;
  const badge = waiting ? `<span class="place-need">${escapeHtml(TEXT.needYouCount(waiting))}</span>` : '';
  return `<button type="button" class="place${current ? ' cur' : ''}" data-layout="${view.id}"${current ? ' aria-current="page"' : ''} title="${escapeHtml(`${view.label} (${viewKey(view, index)})`)}" aria-keyshortcuts="${viewKey(view, index)}">`
    + `${iconSvg(view.id)}<span>${escapeHtml(view.label)}</span>${badge}<kbd>${viewKey(view, index)}</kbd></button>`;
}

// The tabs. The views across sessions are places at the top of the sessions list (#places); the header keeps a copy of
// them that shows only while that list is hidden. Then the session's views, whose tooltip says what they show (the
// session picked on the left, or All activity). Drawn again when the selection or a session's name changes
// (renderHeader), and only when something in them did.
let lastViewTabsHtml = '', lastPlacesHtml = '';
function renderViewTabs() {
  const shown = visibleViews();
  /** @type {(ids: string[]) => string} */
  const tabs = ids => ids.flatMap(id => shown.filter(view => view.id === id)).map(view => viewTabHtml(view, shown)).join('');
  const scope = viewScopeLabel();
  // on Home, only those that show something without a session picked
  const sessionTabs = tabs(SESSION_VIEWS.filter(id => state.view !== 'home' || isViewAvailable(id)));
  const html = `<div class="layouts vplaces" role="group" aria-label="${escapeHtml(TEXT.viewGroups.workspace)}">${tabs(WORKSPACE_VIEWS)}</div>`
    + (sessionTabs
      ? `<div class="vsession" title="${escapeHtml(TEXT.viewGroups.scopeTitle(scope))}">`
        + `<div class="layouts" role="group" aria-label="${escapeHtml(TEXT.viewGroups.session(scope))}">${sessionTabs}</div></div>`
      : '');
  if (html !== lastViewTabsHtml) {
    lastViewTabsHtml = html;
    elementById('layouts').innerHTML = html;
  }
  const places = elementById('places');
  const placesHtml = WORKSPACE_VIEWS.flatMap(id => shown.filter(view => view.id === id)).map(view => placeHtml(view, shown)).join('');
  if (places && placesHtml !== lastPlacesHtml) {
    lastPlacesHtml = placesHtml;
    places.innerHTML = placesHtml;
  }
}

function renderSettingsViews() {
  const box = elementById('settingsViews');
  if (!box) return;
  const focused = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.toggleView;
  const shown = visibleViews();
  /** @type {(ids: string[]) => string} */
  const groupHtml = ids => `<div class="hmenu-vgroup">${ids.map(id => {
    const view = /** @type {View} */ (VIEWS.find(v => v.id === id));
    const locked = ALWAYS_SHOWN_VIEWS.has(id);
    const checked = !hiddenViews.has(id);
    const keyIndex = shown.indexOf(view);
    const key = keyIndex >= 0 ? `<kbd class="hmenu-key">${viewKey(view, keyIndex)}</kbd>` : '<span class="hmenu-key"></span>';
    // a row: the view, "always shown" for Home and Usage, its key, and a switch (the checkbox, drawn as one)
    return `<label class="hmenu-view${locked ? ' locked' : ''}"><input type="checkbox" class="hswitch-box" data-toggle-view="${id}"${checked ? ' checked' : ''}${locked ? ' disabled' : ''}>`
      + `<span class="hmenu-vname">${escapeHtml(view.label)}</span>${locked ? `<span class="hmenu-note">${escapeHtml(TEXT.alwaysShown)}</span>` : ''}${key}<span class="hswitch" aria-hidden="true"></span></label>`;
  }).join('')}</div>`;
  box.innerHTML = groupHtml(WORKSPACE_VIEWS) + groupHtml(SESSION_VIEWS);
  if (focused) box.querySelector?.(`[data-toggle-view="${focused}"]`)?.focus();
}

/** @type {(id: string, visible: boolean) => void} */
function setViewVisible(id, visible) {
  if (!TOGGLEABLE_VIEWS.has(id)) return;
  if (visible) hiddenViews.delete(id);
  else hiddenViews.add(id);
  storage.set(SETTING_KEYS.hiddenViews, JSON.stringify([...hiddenViews]));
  if (!visible && state.view === id) setView('home', 'replace');
  else renderViewTabs();
  renderSettingsViews();
  if (id === 'compare' && typeof scheduleRender === 'function') scheduleRender('sessions');
  if (id === 'analyze' && state.view === 'home') { viewNeedsDrawing = true; if (typeof scheduleRender === 'function') scheduleRender('view'); }
}

/**
 * @param {string} id
 * @param {string} [sessionId]
 */
function openSessionView(id, sessionId = state.scope) {
  const oneSession = sessionId !== ALL_SESSIONS || state.sessions.size === 1;
  const canOpen = isViewShown(id) && (!ONE_SESSION_VIEWS.has(id) || oneSession);
  const next = canOpen ? id : firstVisibleSessionView(sessionId);
  if (next) setView(next);
}

// a session picked on the left, by the keys or on Home: from a view across sessions, on to the session view used last,
// or the first visible session view when that one is hidden or has nothing to show for it
/** @type {(sessionId: string) => void} */
function openSessionViews(sessionId) {
  if (!isWorkspaceView(state.view)) return;
  const oneSession = sessionId !== ALL_SESSIONS || state.sessions.size === 1;
  const canUseLast = isViewShown(lastSessionView) && (!ONE_SESSION_VIEWS.has(lastSessionView) || oneSession);
  const next = canUseLast ? lastSessionView : firstVisibleSessionView(sessionId);
  if (next) setView(next);
}

// the selection changed to All activity under Changes, Context or Analyze, or the open view was hidden
function leaveUnavailableView() {
  if (!isViewShown(state.view)) return setView('home', 'replace');
  if (!isViewAvailable(state.view)) setView(firstVisibleSessionView(state.scope) || 'home', 'replace');
}

/** @type {(id: string, historyMode?: 'push' | 'replace' | 'none') => void} */
function setView(id, historyMode = 'push') {
  if (!isViewShown(id)) id = 'home';
  if (historyMode !== 'none') {
    const address = new URL(location.href);
    if (address.searchParams.get('layout') !== id) {
      address.searchParams.set('layout', id);
      const relativeAddress = address.pathname + address.search + address.hash;
      history[/** @type {'pushState' | 'replaceState'} */ (historyMode + 'State')](null, '', relativeAddress);
    }
  }
  state.view = id;
  storage.set(SETTING_KEYS.layout, id);
  if (SESSION_VIEWS.includes(id)) storage.set(SETTING_KEYS.sessionView, lastSessionView = id);
  /** @type {HTMLElement} */ (document.querySelector('.stage')).dataset.layout = id;
  elementById('filters').dataset.layout = id;
  elementById('panels').dataset.layout = id;
  elementById('panels').toggleAttribute('data-no-details', VIEWS_WITHOUT_DETAILS.has(id));
  document.body.toggleAttribute('data-compare-wide', id === 'compare' && compareWide); // features/compare
  fitPanelsToWindow(); // the filters may have been hidden or shown
  renderViewTabs();
  viewNeedsDrawing = true;
  activityChanged = true;
  renderDetails(); // Details follows the Context view's order
  if (id === 'overview') scheduleRender('mid');
  if (id === 'usage') showUsage();
  if (id === 'limits') void loadLimits();
  if (id === 'left-behind') void loadLeftBehindPage();
  if (typeof announceLinkedPlace === 'function') announceLinkedPlace(); // the linked tabs learn the view (features/linked)
}

function viewHtml() {
  if (state.view === 'home') return homeViewHtml(runningTilesHtml());
  if (state.view === 'chat') return chatViewHtml();
  if (state.view === 'changes') return changesViewHtml();
  if (state.view === 'context') return contextViewHtml();
  if (state.view === 'analyze') return analyzeViewHtml();
  if (state.view === 'compare') return compareViewHtml();
  if (state.view === 'usage') return usageViewHtml();
  if (state.view === 'limits') return limitsViewHtml();
  if (state.view === 'left-behind') return leftBehindViewHtml();
  return routeViewHtml();
}

// ---- keeping each view's scroll position across re-renders
/** @type {(box: HTMLElement) => void} */
function rememberContextScroll(box) {
  const scroller = box.querySelector('.cxs');
  // newest is on top: hold the view still as items arrive above it
  if (scroller) contextScroll = { sessionId: contextView.sessionId, fromBottom: scroller.scrollHeight - scroller.scrollTop, atTop: scroller.scrollTop < 8 };
}

/** @type {(box: HTMLElement) => void} */
function restoreContextScroll(box) {
  const scroller = box.querySelector('.cxs');
  if (!scroller) return;
  if (contextScroll.sessionId === contextView.sessionId) {
    scroller.scrollTop = contextScroll.atTop ? 0 : scroller.scrollHeight - contextScroll.fromBottom;
  }
  // a turn picked outside the view (Prev / Next, keys, another view) scrolls to that turn's header
  const turnKey = state.selectedTurnKey;
  const pickedHere = Date.now() - lastContextClickAt <= 600;
  const header = turnKey && turnKey !== contextTurnShown && !pickedHere && scroller.querySelector(`.cxturn[data-tk="${CSS.escape(turnKey)}"]`);
  if (header && header.classList.contains('shut')) setContextTurnCollapsed(header, false);
  if (header) scroller.scrollTop += header.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 4;
  contextTurnShown = turnKey;
}

/** @type {(scroller: HTMLElement) => boolean} */
const isScrolledToBottom = scroller => scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8;

// chat: jump to the selected turn when it changes; otherwise follow the bottom unless scrolled up
/** @type {(box: HTMLElement) => void} */
function restoreChatScroll(box) {
  const chat = box.querySelector('.chat');
  if (!chat) return;
  const previous = chatScroll;
  chatScroll = /** @type {typeof chatScroll} */ ({ turnKey: state.selectedTurnKey }); // remember() below fills it in
  const selected = state.selectedTurnKey && chat.querySelector(`.cturn[data-tk="${CSS.escape(state.selectedTurnKey)}"]`);
  if (selected && previous.turnKey !== state.selectedTurnKey) chat.scrollTop = selected.offsetTop - chat.offsetTop - 8;
  else chat.scrollTop = previous.atBottom !== false ? chat.scrollHeight : previous.top;
  const remember = () => { chatScroll.atBottom = isScrolledToBottom(chat); chatScroll.top = chat.scrollTop; };
  chat.onscroll = remember;
  remember();
}

// home, compare, usage and left behind (a .usage page too): the whole view scrolls, and live updates redraw it often, so keep where you
// scrolled to
/** @type {(box: HTMLElement) => number} */
const rememberHomeScroll = box => box.querySelector('.home, .cmp, .usage')?.scrollTop ?? 0;

/** @type {(box: HTMLElement, top: number) => void} */
function restoreHomeScroll(box, top) {
  const home = box.querySelector('.home, .cmp, .usage');
  if (home) home.scrollTop = top;
}

// route: a click inside it (a stop, a turn's header or its toggle) leaves what was clicked where it is under the mouse;
// a turn picked anywhere else (Prev / Next, keys, Details, Overview, Chat) is brought into view if it is out of sight;
// otherwise the scroll position stays
const ROUTE_ANCHOR_MS = 2000; // how long a click inside the route holds its place, for the redraw it causes
/** @type {{ selector: string, offset: number, at: number } | null} */
let routeClickAnchor = null;  // { selector, offset, at }: what was clicked, and how far below the top of the box

/** @type {(target: Element | null) => void} */
function anchorRouteClick(target) {
  const scroller = viewBox().querySelector('.mscroll');
  const item = target && scroller?.contains(target) ? target.closest('[data-tog], [data-key], [data-seqs]') : null;
  if (!scroller || !item || !scroller.contains(item)) { routeClickAnchor = null; return; }
  const selector = item.dataset.tog ? `[data-tog="${CSS.escape(item.dataset.tog)}"]`
    : item.dataset.key ? `[data-key="${CSS.escape(item.dataset.key)}"]`
      : `[data-seqs~="${CSS.escape(dataOf(item, 'seqs').trim().split(/\s+/)[0])}"]`;
  routeClickAnchor = { selector, offset: item.getBoundingClientRect().top - scroller.getBoundingClientRect().top, at: Date.now() };
}

/** @typedef {{ focusedTurn: string | undefined, top: number }} RouteScroll */
/** @type {(box: HTMLElement) => RouteScroll} */
function rememberRouteScroll(box) {
  const scroller = box.querySelector('.mscroll');
  return { focusedTurn: scroller?.dataset.focus, top: scroller ? scroller.scrollTop : 0 };
}

/** @type {(box: HTMLElement, before: RouteScroll) => void} */
function restoreRouteScroll(box, before) {
  const scroller = box.querySelector('.mscroll');
  if (!scroller) return;
  scroller.scrollTop = before.top;
  const anchor = routeClickAnchor && Date.now() - routeClickAnchor.at <= ROUTE_ANCHOR_MS && scroller.querySelector(routeClickAnchor.selector);
  if (anchor && routeClickAnchor) {
    scroller.scrollTop += anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top - routeClickAnchor.offset;
    return;
  }
  if (scroller.dataset.focus === before.focusedTurn) return;
  const turnTop = Number(scroller.dataset.fy);
  const inSight = turnTop >= before.top && turnTop <= before.top + scroller.clientHeight - 60;
  if (!inSight) scroller.scrollTop = turnTop;
}

// draws the view in #alt when something changed (at most every VIEW_REDRAW_MS otherwise)
// the control in the view with the keyboard focus, as a selector a redraw can find it again by: its element, first
// class and first data-* attribute (a tile of Home's Running section, a Focus button). Where that is not one control
// only, or changes, the control has a data-focus-key; data-focus-next is the key of the one to go to when it is gone.
// The selectors to try, in order; none when no control of the view has the focus
/** @type {(box: HTMLElement) => string[]} */
function focusedControlSelectors(box) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === box || !box.contains(active)) return [];
  const { focusKey, focusNext } = active.dataset;
  if (focusKey) return [focusKey, focusNext].flatMap(key => (key ? [`[data-focus-key="${CSS.escape(key)}"]`] : []));
  const data = [...active.attributes].find(attribute => attribute.name.startsWith('data-'));
  if (!data) return [];
  const className = active.classList[0] ? `.${CSS.escape(active.classList[0])}` : '';
  return [`${active.tagName.toLowerCase()}${className}[${data.name}="${CSS.escape(data.value)}"]`];
}

/** @type {(now: number) => void} */
function drawView(now) {
  if (!viewNeedsDrawing && now - lastViewDrawAt < VIEW_REDRAW_MS) return;
  if (pointerHeld) return; // a click in progress: drawn once it is released (rendering.js)
  viewNeedsDrawing = false;
  lastViewDrawAt = now;
  renderSessionWaits();
  // a menu open in the view (Compare's session picker) would close under a redraw: drawn once it is left
  if (document.activeElement?.tagName === 'SELECT' && viewBox().contains(document.activeElement)) return;
  if (state.view === 'overview') return; // the overview is #mid, drawn by renderOverview
  const html = viewHtml();
  if (html === lastViewHtml) return;
  lastViewHtml = html;

  const box = viewBox();
  const routeScroll = rememberRouteScroll(box), homeScroll = rememberHomeScroll(box);
  const focusedPin = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset.pinSession;
  const wasInPins = focusedPin && document.activeElement?.closest('.hpins');
  const focusedControl = focusedPin ? [] : focusedControlSelectors(box);
  rememberContextScroll(box);
  const analyzeScroll = rememberAnalyzeScroll(box), changesScroll = rememberChangesScroll(box), comparedDiffs = rememberComparedDiffs(box);
  const focusedBefore = document.activeElement;
  const updatedInPlace = /** @type {Record<string, string | undefined>} */ ({ home: '.home', limits: '.limpage', 'left-behind': '.leftpage' })[state.view];
  if (updatedInPlace && box.querySelector(updatedInPlace)) updateHtml(box, withAnimationPhase(html, now)); // what did not change stays as it is
  else {
    box.innerHTML = withAnimationPhase(html, now);
    restoreHomeScroll(box, homeScroll);
  }
  if (state.view === 'compare') returnToComparePlace(box);
  if (state.view === 'compare') keepCompareCardsPinned(); // before the first scroll too: a focused control stops below the cards
  if (state.view === 'home') showScreenPictures(box); // features/mission-control keeps the pictures out of the HTML
  const focusGone = document.activeElement !== focusedBefore; // the control with the focus was drawn again
  if (focusGone && focusedPin && state.view === 'home') {
    const selector = `[data-pin-session="${CSS.escape(focusedPin)}"]`;
    const pin = box.querySelector(`${wasInPins ? '.hpins' : '.hsessions'} ${selector}`) || box.querySelector(selector);
    pin?.focus({ preventScroll: true });
  }
  if (focusGone) focusedControl.map(selector => box.querySelector(selector)).find(Boolean)?.focus({ preventScroll: true });
  restoreContextScroll(box);
  restoreAnalyzeScroll(box, analyzeScroll);
  restoreChangesScroll(box, changesScroll);
  restoreComparedDiffs(box, comparedDiffs);
  applyHoverHighlights();
  restoreChatScroll(box);
  restoreRouteScroll(box, routeScroll);
}
