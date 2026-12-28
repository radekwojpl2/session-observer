'use strict';
// Session Observer dashboard — the header: the version (linked to its release notes), connection, working sessions,
// Freeze, the Settings menu (theme, glass, language, Report an issue, Storage…) and the GitHub button.
// (The Notify menu is features/alerts.)
const PAGE_TITLE = document.title;
const REPO_URL = 'https://github.com/radekwojpl2/session-observer';

// the server's version, linked to its release notes (release-please tags each release v<version>). After an update with
// new features it has a dot, and links to the notes of the release that brought them, until it is clicked
// (features/updates)
/** @type {(version: string | null) => void} */
function renderVersion(version) {
  const label = elementById('ver');
  label.textContent = version || '';
  const newRelease = newFeatureRelease(version);
  label.classList.toggle('is-new', !!newRelease);
  if (version) label.href = `${REPO_URL}/releases/tag/v${encodeURIComponent(newRelease || version)}`;
  else label.removeAttribute('href');
  label.title = newRelease ? TEXT.whatsNew(newRelease) : TEXT.verTitle + (version ? ' ' + TEXT.releaseNotes : '');
  if (newRelease) label.setAttribute('aria-label', label.title);
  else label.removeAttribute('aria-label');
}

// says a new wait to a screen reader; those that waited when the page opened are only noted
/** @type {Set<string> | null} */
let saidWaitKeys = null;
/** @param {DashboardSession[]} waiting */
function announceWaits(waiting) {
  const said = saidWaitKeys;
  const fresh = said && waiting.filter(session => waitsOf(session).some(wait => !said.has(alertWaitKey(session, wait))));
  if (fresh?.length) elementById('waitNews').textContent = fresh.map(session => TEXT.alerts.needsYou(sessionName(session))).join('. ');
  if (saidWaitKeys || state.connected) saidWaitKeys = waitKeysOf(waiting);
}

// says to a screen reader that the connection was lost, and that it is back
let saidConnectionLost = false;
function announceConnection() {
  const lostAt = state.connectionLostAt, lost = !!lostAt;
  if (lost === saidConnectionLost) return;
  saidConnectionLost = lost;
  elementById('waitNews').textContent = lostAt ? TEXT.home.connectionLost(formatTime(lostAt)) : TEXT.home.connectionBack;
}

let lastPauseHtml = '', lastBusyHtml = '';
function renderHeader() {
  const connection = elementById('conn'), pill = /** @type {HTMLElement} */ (connection.parentElement);
  connection.className = 'dot ' + (state.connected ? 'on' : 'bad');
  elementById('connTxt').textContent = state.connected ? TEXT.live : TEXT.disconnected;
  // live is the normal state, so it shows nothing: the pill appears only while the connection is lost or not yet made
  pill.hidden = state.connected;
  // a session waiting on you is counted there, not as working
  const workingSessions = [...state.sessions.values()].filter(session => sessionActivity(session) === 'working').length;
  const waiting = sessionsNeedingYou([...state.sessions.values()]), waitingOnYou = waiting.length;
  announceConnection(); // before the waits: a new one matters more
  announceWaits(waiting);
  // the working count is a number beside a dot; its tooltip says it in words
  const busy = elementById('hdrBusy');
  busy.title = TEXT.working(workingSessions);
  busy.setAttribute('aria-label', TEXT.working(workingSessions));
  const busyHtml = `<span class="dot on${workingSessions ? ' busy' : ''}"></span><span class="busy-n">${workingSessions}</span>`
    + (waitingOnYou ? `<button class="hdr-need" data-go-home><span class="dot need"></span>${escapeHtml(TEXT.needYouN(waitingOnYou))}</button>` : '');
  if (busyHtml !== lastBusyHtml) busy.innerHTML = lastBusyHtml = busyHtml; // (else it keeps its keyboard focus)
  // the browser tab says so too, so a wait shows from another tab
  document.title = (waitingOnYou ? `(${waitingOnYou}) ` : '') + PAGE_TITLE;
  pill.title = TEXT.connTitle + (state.lastUpdateAt ? TEXT.lastUpdate(formatTime(state.lastUpdateAt)) : '');
  // Freeze is a pause mark (its name is there for screen readers); frozen, the button fills and says how many events wait
  const pause = elementById('pause');
  const pauseHtml = iconSvg(state.frozen ? 'play' : 'pause', 'ic solid') + `<span>${escapeHtml(state.frozen ? TEXT.unfreeze(state.frozenEvents.length) : TEXT.freeze)}</span>`;
  if (pauseHtml !== lastPauseHtml) pause.innerHTML = lastPauseHtml = pauseHtml;
  pause.classList.toggle('on', state.frozen);
  pause.setAttribute('aria-pressed', String(state.frozen));
  elementById('pauseMenu').textContent = state.frozen ? TEXT.unfreeze(state.frozenEvents.length) : TEXT.freeze;
  renderLinkedButton(); // its label, in the language picked (features/linked)
  announceLinkedPlace(); // the session changed: the linked tabs learn it
  renderViewTabs(); // the session's views follow the selection and its name (views.js)
}

function applyTheme() {
  const root = document.documentElement;
  if (state.theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = state.theme;
  // Theme: Auto, Light or Dark, the picked one raised
  for (const button of elementById('theme').querySelectorAll('[data-theme-pick]')) {
    const pick = dataOf(button, 'themePick');
    button.textContent = /** @type {Record<string, string>} */ (TEXT.themes)[pick] || pick;
    button.setAttribute('aria-checked', String(pick === state.theme));
  }
}

// Glass: the header's tools, the menus and the dialogs are see-through, with a blur. Off, they are solid. The page also
// turns it off by itself where the system asks for less transparency or the browser cannot blur (dashboard.css).
function applyGlass() {
  const on = storage.get(SETTING_KEYS.glass, 'on') !== 'off';
  if (on) delete document.documentElement.dataset.glass;
  else document.documentElement.dataset.glass = 'off';
  elementById('glass').checked = on; // a switch in Settings
}

function initLanguageMenu() {
  // Auto follows the browser; a choice is remembered, and the page reloads in it
  const saved = storage.get(LANGUAGE_STORAGE_KEY, '');
  const menu = elementById('lang');
  menu.innerHTML = `<option value="">${escapeHtml(TEXT.langAuto)}</option>`
    + Object.entries(LANGUAGE_NAMES).map(([code, name]) => `<option value="${code}">${escapeHtml(name)}</option>`).join('');
  menu.value = TRANSLATIONS[saved] ? saved : '';
  menu.onchange = () => { storage.set(LANGUAGE_STORAGE_KEY, menu.value); location.reload(); };
}

// Freeze holds the live updates back; again lets them in (the button, or p)
function toggleFrozen() {
  state.frozen = !state.frozen;
  if (state.frozen) holdSessions();
  else {
    state.frozenSessions = state.frozenAt = null;
    applyFrozenEvents();
    if (state.eventsMissed) void loadScope();
    state.eventsMissed = false;
    if (usageView.stale) requestUsage(); // features/usage: held back while frozen
    scheduleRender('sessions', 'mid');
  }
  scheduleRender('header');
}

// a dropdown menu opens under its button, right edges lined up. In a narrow window the header wraps and the button
// can land at the left of a line, where that box would start outside the window: it moves back in, MENU_MARGIN_PX
// from the edge
const MENU_MARGIN_PX = 8;
/** @type {(menu: HTMLDetailsElement) => void} */
function keepMenuInWindow(menu) {
  const box = menu.querySelector('.hmenu-box');
  if (!box) return;
  box.style.transform = '';
  if (!menu.open) return;
  const { left, right } = box.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const shift = left < MENU_MARGIN_PX ? MENU_MARGIN_PX - left
    : right > width - MENU_MARGIN_PX ? width - MENU_MARGIN_PX - right : 0;
  if (shift) box.style.transform = `translateX(${Math.round(shift)}px)`;
}

function initHeaderButtons() {
  elementById('repoLink').href = REPO_URL;
  elementById('reportIssue').href = REPO_URL + '/issues/new';
  elementById('theme').onclick = event => {
    const pick = closestTo(event, '[data-theme-pick]');
    if (!pick) return;
    state.theme = dataOf(pick, 'themePick');
    storage.set(SETTING_KEYS.theme, state.theme);
    applyTheme();
  };
  const glass = elementById('glass');
  glass.onchange = () => {
    storage.set(SETTING_KEYS.glass, glass.checked ? 'on' : 'off');
    applyGlass();
  };
  // past the header and the sessions, to the view (a link would change the address, which holds the session)
  elementById('skipToContent').onclick = () => elementById('center').focus();
  elementById('places').setAttribute('aria-label', TEXT.viewGroups.workspace);
  elementById('pause').onclick = toggleFrozen;
  // the same in Settings, for a compact window (dashboard.html)
  elementById('pauseMenu').onclick = toggleFrozen;
  elementById('keysHelpMenu').onclick = () => {
    elementById('settings').open = false;
    elementById('keysHelp').click();
  };
  elementById('repoLinkMenu').href = REPO_URL;
  // the dropdown menus (Settings here, Filters in the filter bar) close on a click outside them, or on Esc, which then
  // goes no further (it does not also close the turn)
  const menus = /** @type {HTMLDetailsElement[]} */ ([...document.querySelectorAll('details.hmenu')]);
  document.addEventListener('click', event => {
    for (const menu of menus) if (menu.open && !menu.contains(targetOf(event, Node))) menu.open = false;
  });
  window.addEventListener('resize', () => { for (const menu of menus) if (menu.open) keepMenuInWindow(menu); });
  for (const menu of menus) {
    menu.addEventListener('toggle', () => keepMenuInWindow(menu));
    menu.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menu.open) return;
      event.stopPropagation();
      menu.open = false;
      /** @type {HTMLElement} */ (menu.querySelector('summary')).focus();
    });
  }
  elementById('hdrBusy').onclick = event => { if (closestTo(event, '[data-go-home]')) goToWaits(); };
}
