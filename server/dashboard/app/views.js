'use strict';
// Session Observer dashboard — the middle stage: switching between the views, and drawing the one shown.
// The header shows the views in two groups. Across sessions — the session picked on the left changes nothing in them:
//   home     — what waits on you, a live picture of each running agent's window (a click brings it
//              to the front, features/mission-control), and every agent as a tree (project → session → subagents)
//   usage    — what every session cost and used, day by day (features/usage)
//   compare  — up to three sessions side by side: the same task run again, or by different agents
// The session's — they show the session picked on the left, or All activity:
//   overview — stat tiles, charts and lists (#mid, drawn by renderOverview)
//   route    — the current turn as a metro line: every model step and tool call is a stop
//   chat     — the conversation as a messenger: prompts, the agent's replies, tool calls as chips
//   context  — one session's whole conversation in full, read from its transcript (one session only)
//   analyze  — prompts that give one session's JSON export to an agent to analyse (one session only)
// The keys 1–9 follow this order, among the views shown (features/shortcuts).
// Settings → Views hides the views a user does not use (all but Home and Usage); the choice is kept in this browser.
const WORKSPACE_VIEWS = ['home', 'usage', 'compare'];
const SESSION_VIEWS = ['overview', 'route', 'chat', 'context', 'analyze'];
const ONE_SESSION_VIEWS = new Set(['context', 'analyze']); // with All activity they have nothing to show
const DEFAULT_SESSION_VIEW = 'route';
const VIEWS = [...WORKSPACE_VIEWS, ...SESSION_VIEWS].map(id => ({ id, label: TEXT.views[id] }));
const VIEWS_WITHOUT_DETAILS = new Set(['home', 'analyze', 'compare', 'usage']); // they use the Details panel's room themselves
const VIEW_REDRAW_MS = 250;
let lastViewDrawAt = 0;
let lastViewHtml = '';
let contextTurnShown = null; // the selected turn the Context view last scrolled to
// the session view used last: picking a session on the left from Home, Usage or Compare opens it
let lastSessionView = SESSION_VIEWS.includes(storage.get(SETTING_KEYS.sessionView)) ? storage.get(SETTING_KEYS.sessionView) : DEFAULT_SESSION_VIEW;
const ALWAYS_SHOWN_VIEWS = new Set(['home', 'usage']);

// the views hidden in Settings → Views. The hidden ones are kept, not the shown ones, so a view added later shows.
function readHiddenViews() {
  let saved;
  try { saved = JSON.parse(storage.get(SETTING_KEYS.hiddenViews, '[]')); } catch { saved = []; }
  const known = id => VIEWS.some(view => view.id === id) && !ALWAYS_SHOWN_VIEWS.has(id);
  return new Set(Array.isArray(saved) ? saved.filter(known) : []);
}
let hiddenViews = readHiddenViews();
const isViewShown = id => !hiddenViews.has(id);
// the views in the header, in the order of their tabs and keys
const shownViews = () => VIEWS.filter(view => isViewShown(view.id));

const isWorkspaceView = id => WORKSPACE_VIEWS.includes(id);
// the session the session views show, if one: the selected one, or the only one there is (Context and Analyze)
const hasOneSession = () => state.scope !== ALL_SESSIONS || state.sessions.size === 1;
// a view the header offers now, or once sessionId is selected: Context and Analyze only with one session
const isViewAvailable = (id, sessionId) => !ONE_SESSION_VIEWS.has(id)
  || (sessionId === undefined ? hasOneSession() : sessionId !== ALL_SESSIONS || state.sessions.size === 1);

// what the session views show: the selected session's name, or All activity
function viewScopeLabel() {
  const session = state.scope !== ALL_SESSIONS && state.sessions.get(state.scope);
  return session ? sessionName(session) : TEXT.allActivity;
}

function viewTabHtml(view) {
  const index = shownViews().indexOf(view), current = view.id === state.view, available = isViewAvailable(view.id);
  // each tab's tooltip names its key (1 – 9, features/shortcuts); a tab with nothing to show says why
  const title = available ? `${view.label} (${index + 1})` : TEXT.viewGroups.needsSession;
  return `<button role="tab" aria-selected="${current}" data-layout="${view.id}" class="${current ? 'cur' : ''}"${available ? '' : ' aria-disabled="true"'} title="${escapeHtml(title)}" aria-keyshortcuts="${index + 1}">${view.label}</button>`;
}

// the tabs: the views across sessions, then what the session's views show, and their tabs. Drawn again when the
// selection or a session's name changes (renderHeader), and only when something in them did.
const VIEW_SCOPE_MAX = 32; // characters of the session's name before its views
let lastViewTabsHtml = '';
function renderViewTabs() {
  const tabs = ids => shownViews().filter(view => ids.includes(view.id)).map(viewTabHtml).join('');
  const scope = viewScopeLabel();
  // with every session view hidden, neither the session's name nor its tabs
  const sessionTabs = SESSION_VIEWS.some(isViewShown);
  const html = `<div class="layouts" role="tablist" aria-label="${escapeHtml(TEXT.viewGroups.workspace)}">${tabs(WORKSPACE_VIEWS)}</div>`
    + (!sessionTabs ? '' : `<div class="vsession"><span class="vscope${state.scope === ALL_SESSIONS ? ' all' : ''}" title="${escapeHtml(TEXT.viewGroups.scopeTitle(scope))}">${escapeHtml(shorten(scope, VIEW_SCOPE_MAX))}</span>`
    + `<div class="layouts" role="tablist" aria-label="${escapeHtml(TEXT.viewGroups.session(scope))}">${tabs(SESSION_VIEWS)}</div></div>`);
  if (html === lastViewTabsHtml) return;
  lastViewTabsHtml = html;
  elementById('layouts').innerHTML = html;
}

// a session picked on the left (a click or the keys): from a view across sessions, on to the session view used last,
// or else the first session view shown that has something to show for it. With none shown, the view open stays.
function openSessionViews(sessionId) {
  if (!isWorkspaceView(state.view)) return;
  const allActivity = sessionId === ALL_SESSIONS && state.sessions.size !== 1;
  const canOpen = id => isViewShown(id) && !(allActivity && ONE_SESSION_VIEWS.has(id));
  const view = [lastSessionView, ...SESSION_VIEWS].find(canOpen);
  if (view) setView(view);
}

// the view to open in place of a hidden one: for a session view, the first session view shown that has something to
// show, else the view open stays; for Compare, Home. sessionId: the session the caller selects next, if one.
function shownViewFor(id, sessionId) {
  if (!VIEWS.some(view => view.id === id)) return 'home';
  if (isViewShown(id)) return id;
  if (!SESSION_VIEWS.includes(id)) return 'home';
  const other = SESSION_VIEWS.find(view => isViewShown(view) && isViewAvailable(view, sessionId));
  if (other) return other;
  return isViewShown(state.view) && isViewAvailable(state.view, sessionId) ? state.view : 'home';
}

// the view the address asks for (?layout=…), else the one open last; a link to a hidden view opens Home
function viewFromAddress() {
  const id = new URLSearchParams(location.search).get('layout') || storage.get(SETTING_KEYS.layout, 'home');
  return isViewShown(id) ? id : 'home';
}

// Settings → Views: a checkbox for each view, in the two groups of the header, and the key each view shown gets
function renderViewSettings() {
  const words = TEXT.viewSettings, shown = shownViews();
  const row = view => {
    const always = ALWAYS_SHOWN_VIEWS.has(view.id), key = shown.indexOf(view) + 1;
    return `<label class="hviews-row${always ? ' always' : ''}"><input type="checkbox" data-view-shown="${view.id}"${isViewShown(view.id) ? ' checked' : ''}${always ? ' disabled' : ''}>`
      + `<span class="hviews-name">${escapeHtml(view.label)}</span>${always ? `<span class="hviews-always">${escapeHtml(words.alwaysShown)}</span>` : ''}`
      + `<span class="hviews-key" title="${escapeHtml(key ? words.keyTitle(key) : words.noKey)}">${key && key <= 9 ? key : '–'}</span></label>`;
  };
  const group = (title, ids) => `<div class="hviews-group" role="group" aria-label="${escapeHtml(title)}"><div class="hviews-title">${escapeHtml(title)}</div>`
    + VIEWS.filter(view => ids.includes(view.id)).map(row).join('') + '</div>';
  // a box ticked with the keyboard keeps the focus across the redraw, so Tab and Esc still work in the menu
  const box = elementById('viewSettings'), focused = document.activeElement?.dataset?.viewShown;
  box.innerHTML = `<div class="hviews-head"><span>${escapeHtml(words.title)}</span><span class="hviews-key">${escapeHtml(words.key)}</span></div>`
    + group(TEXT.viewGroups.workspace, WORKSPACE_VIEWS) + group(words.sessionGroup, SESSION_VIEWS);
  if (focused) box.querySelector(`[data-view-shown="${focused}"]`)?.focus();
}

// a view shown or hidden in Settings → Views: the header, the keys and the sessions list's compare control follow;
// a hidden view that is open gives way to another
function setViewShown(id, shown) {
  if (ALWAYS_SHOWN_VIEWS.has(id) || !VIEWS.some(view => view.id === id)) return;
  if (shown) hiddenViews.delete(id);
  else hiddenViews.add(id);
  storage.set(SETTING_KEYS.hiddenViews, JSON.stringify([...hiddenViews]));
  renderViewSettings();
  if (isViewShown(state.view)) renderViewTabs();
  else setView(state.view, 'replace');
  scheduleRender('sessions');
}

// the selection changed to All activity under Context or Analyze: to Overview, which has an all-sessions mode
function leaveUnavailableView() {
  if (!isViewAvailable(state.view)) setView('overview', 'replace');
}

// sessionId: the session the caller selects right after (a click on Home, a notification), so a hidden view gives way
// to one that has something to show for that session, not for the one selected now
function setView(id, historyMode = 'push', sessionId = undefined) {
  id = shownViewFor(id, sessionId); // a jump to a hidden view opens another
  if (historyMode !== 'none') {
    const address = new URL(location.href);
    if (address.searchParams.get('layout') !== id) {
      address.searchParams.set('layout', id);
      const relativeAddress = address.pathname + address.search + address.hash;
      history[historyMode + 'State'](null, '', relativeAddress);
    }
  }
  state.view = id;
  storage.set(SETTING_KEYS.layout, id);
  if (SESSION_VIEWS.includes(id)) storage.set(SETTING_KEYS.sessionView, lastSessionView = id);
  document.querySelector('.stage').dataset.layout = id;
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
}

function viewHtml() {
  if (state.view === 'home') return homeViewHtml(runningTilesHtml());
  if (state.view === 'chat') return chatViewHtml();
  if (state.view === 'context') return contextViewHtml();
  if (state.view === 'analyze') return analyzeViewHtml();
  if (state.view === 'compare') return compareViewHtml();
  if (state.view === 'usage') return usageViewHtml();
  return routeViewHtml();
}

// ---- keeping each view's scroll position across re-renders
function rememberContextScroll(box) {
  const scroller = box.querySelector('.cxs');
  // newest is on top: hold the view still as items arrive above it
  if (scroller) contextScroll = { sessionId: contextView.sessionId, fromBottom: scroller.scrollHeight - scroller.scrollTop, atTop: scroller.scrollTop < 8 };
}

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
  if (header?.classList.contains('shut')) setContextTurnCollapsed(header, false);
  if (header) scroller.scrollTop += header.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 4;
  contextTurnShown = turnKey;
}

const isScrolledToBottom = scroller => scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8;

// chat: jump to the selected turn when it changes; otherwise follow the bottom unless scrolled up
function restoreChatScroll(box) {
  const chat = box.querySelector('.chat');
  if (!chat) return;
  const previous = chatScroll;
  chatScroll = { turnKey: state.selectedTurnKey };
  const selected = state.selectedTurnKey && chat.querySelector(`.cturn[data-tk="${CSS.escape(state.selectedTurnKey)}"]`);
  if (selected && previous.turnKey !== state.selectedTurnKey) chat.scrollTop = selected.offsetTop - chat.offsetTop - 8;
  else chat.scrollTop = previous.atBottom !== false ? chat.scrollHeight : previous.top;
  const remember = () => { chatScroll.atBottom = isScrolledToBottom(chat); chatScroll.top = chat.scrollTop; };
  chat.onscroll = remember;
  remember();
}

// home, compare and usage: the whole view scrolls, and live updates redraw it often, so keep where you
// scrolled to
const rememberHomeScroll = box => box.querySelector('.home, .cmp, .usage')?.scrollTop ?? 0;

function restoreHomeScroll(box, top) {
  const home = box.querySelector('.home, .cmp, .usage');
  if (home) home.scrollTop = top;
}

// route: a click inside it (a stop, a turn's header or its toggle) leaves what was clicked where it is under the mouse;
// a turn picked anywhere else (Prev / Next, keys, Details, Overview, Chat) is brought into view if it is out of sight;
// otherwise the scroll position stays
const ROUTE_ANCHOR_MS = 2000; // how long a click inside the route holds its place, for the redraw it causes
let routeClickAnchor = null;  // { selector, offset, at }: what was clicked, and how far below the top of the box

function anchorRouteClick(target) {
  const scroller = viewBox().querySelector('.mscroll');
  const item = scroller?.contains(target) ? target.closest('[data-tog], [data-key], [data-seqs]') : null;
  if (!item || !scroller.contains(item)) { routeClickAnchor = null; return; }
  const selector = item.dataset.tog ? `[data-tog="${CSS.escape(item.dataset.tog)}"]`
    : item.dataset.key ? `[data-key="${CSS.escape(item.dataset.key)}"]`
      : `[data-seqs~="${CSS.escape(item.dataset.seqs.trim().split(/\s+/)[0])}"]`;
  routeClickAnchor = { selector, offset: item.getBoundingClientRect().top - scroller.getBoundingClientRect().top, at: Date.now() };
}

function rememberRouteScroll(box) {
  const scroller = box.querySelector('.mscroll');
  return { focusedTurn: scroller?.dataset.focus, top: scroller ? scroller.scrollTop : 0 };
}

function restoreRouteScroll(box, before) {
  const scroller = box.querySelector('.mscroll');
  if (!scroller) return;
  scroller.scrollTop = before.top;
  const anchor = routeClickAnchor && Date.now() - routeClickAnchor.at <= ROUTE_ANCHOR_MS && scroller.querySelector(routeClickAnchor.selector);
  if (anchor) {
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
// class and first data-* attribute (a tile of Home's Running section, a Focus button); null when there is none such
function focusedControlSelector(box) {
  const active = document.activeElement;
  if (!active || active === box || !box.contains(active)) return null;
  const data = [...active.attributes].find(attribute => attribute.name.startsWith('data-'));
  if (!data) return null;
  const className = active.classList[0] ? `.${CSS.escape(active.classList[0])}` : '';
  return `${active.tagName.toLowerCase()}${className}[${data.name}="${CSS.escape(data.value)}"]`;
}

function drawView(now) {
  if (!viewNeedsDrawing && now - lastViewDrawAt < VIEW_REDRAW_MS) return;
  if (pointerHeld) return; // a click in progress: drawn once it is released (rendering.js)
  viewNeedsDrawing = false;
  lastViewDrawAt = now;
  // a menu open in the view (Compare's session picker) would close under a redraw: drawn once it is left
  if (document.activeElement?.tagName === 'SELECT' && viewBox().contains(document.activeElement)) return;
  if (state.view === 'overview') return; // the overview is #mid, drawn by renderOverview
  const html = viewHtml();
  if (html === lastViewHtml) return;
  lastViewHtml = html;

  const box = viewBox();
  const routeScroll = rememberRouteScroll(box), homeScroll = rememberHomeScroll(box);
  const focusedPin = document.activeElement?.dataset.pinSession;
  const wasInPins = focusedPin && document.activeElement.closest('.hpins');
  const focusedControl = focusedPin ? null : focusedControlSelector(box);
  rememberContextScroll(box);
  const analyzeScroll = rememberAnalyzeScroll(box);
  box.innerHTML = withAnimationPhase(html, now);
  restoreHomeScroll(box, homeScroll);
  if (state.view === 'home') showScreenPictures(box); // features/mission-control keeps the pictures out of the HTML
  if (focusedPin && state.view === 'home') {
    const selector = `[data-pin-session="${CSS.escape(focusedPin)}"]`;
    const pin = box.querySelector(`${wasInPins ? '.hpins' : '.hsessions'} ${selector}`) || box.querySelector(selector);
    pin?.focus({ preventScroll: true });
  }
  if (focusedControl) box.querySelector(focusedControl)?.focus({ preventScroll: true });
  restoreContextScroll(box);
  restoreAnalyzeScroll(box, analyzeScroll);
  applyHoverHighlights();
  restoreChatScroll(box);
  restoreRouteScroll(box, routeScroll);
}
