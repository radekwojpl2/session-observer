'use strict';
// Session Observer dashboard — the header: the version (linked to its release notes), connection, working sessions,
// Freeze, the Settings menu (theme, language, Report an issue, Storage…) and the GitHub button.
// (The Notify menu is features/alerts.)
const NEXT_THEME = { auto: 'dark', dark: 'light', light: 'auto' };
const PAGE_TITLE = document.title;
const REPO_URL = 'https://github.com/radekwojpl2/session-observer';

// the server's version, linked to its release notes (release-please tags each release v<version>)
function renderVersion(version) {
  const label = elementById('ver');
  label.textContent = version ? 'v' + version : '';
  if (version) label.href = `${REPO_URL}/releases/tag/v${encodeURIComponent(version)}`;
  else label.removeAttribute('href');
  label.title = TEXT.verTitle + (version ? ' ' + TEXT.releaseNotes : '');
}

function renderHeader() {
  const connection = elementById('conn');
  connection.className = 'dot ' + (state.connected ? 'on' : 'bad');
  elementById('connTxt').textContent = state.connected ? TEXT.live : TEXT.disconnected;
  // a session waiting on you is counted there, not as working
  const workingSessions = [...state.sessions.values()].filter(session => sessionActivity(session) === 'working').length;
  const waitingOnYou = sessionsNeedingYou([...state.sessions.values()]).length;
  elementById('hdrBusy').innerHTML = `<span class="dot ${workingSessions ? 'busy' : ''}"></span>${escapeHtml(TEXT.working(workingSessions))}`
    + (waitingOnYou ? `<button class="hdr-need" data-go-home><span class="dot need"></span>${escapeHtml(TEXT.needYouN(waitingOnYou))}</button>` : '');
  // the browser tab says so too, so a wait shows from another tab
  document.title = (waitingOnYou ? `(${waitingOnYou}) ` : '') + PAGE_TITLE;
  connection.parentElement.title = TEXT.connTitle + (state.lastUpdateAt ? TEXT.lastUpdate(formatTime(state.lastUpdateAt)) : '');
  elementById('pause').textContent = state.frozen ? TEXT.unfreeze(state.frozenEvents.length) : TEXT.freeze;
  elementById('pause').classList.toggle('on', state.frozen);
  renderViewTabs(); // the session's views follow the selection and its name (views.js)
}

function applyTheme() {
  const root = document.documentElement;
  if (state.theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = state.theme;
  elementById('theme').textContent = TEXT.theme(TEXT.themes[state.theme] || state.theme);
}

function initLanguageMenu() {
  // Auto follows the browser; a choice is remembered, and the page reloads in it
  const saved = storage.get(LANGUAGE_STORAGE_KEY, '');
  const menu = elementById('lang');
  menu.innerHTML = `<option value="">${escapeHtml(TEXT.langAuto)}</option>`
    + Object.entries(LANGUAGE_NAMES).map(([code, name]) => `<option value="${code}">${escapeHtml(name)}</option>`).join('');
  menu.value = TRANSLATIONS[saved] ? saved : '';
  menu.onchange = event => { storage.set(LANGUAGE_STORAGE_KEY, event.target.value); location.reload(); };
}

// Freeze holds the live updates back; again lets them in (the button, or p)
function toggleFrozen() {
  state.frozen = !state.frozen;
  if (!state.frozen) {
    applyFrozenEvents();
    if (usageView.stale) requestUsage(); // features/usage: held back while frozen
    scheduleRender('sessions', 'mid');
  }
  scheduleRender('header');
}

// a dropdown menu opens under its button, right edges lined up. In a narrow window the header wraps and the button
// can land at the left of a line, where that box would start outside the window: it moves back in, MENU_MARGIN_PX
// from the edge
const MENU_MARGIN_PX = 8;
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
  elementById('theme').onclick = () => {
    state.theme = NEXT_THEME[state.theme] || 'auto';
    storage.set(SETTING_KEYS.theme, state.theme);
    applyTheme();
  };
  elementById('pause').onclick = toggleFrozen;
  // the dropdown menus (Settings here, Filters in the filter bar) close on a click outside them, or on Esc, which then
  // goes no further (it does not also close the turn)
  const menus = [...document.querySelectorAll('details.hmenu')];
  document.addEventListener('click', event => {
    for (const menu of menus) if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  window.addEventListener('resize', () => { for (const menu of menus) if (menu.open) keepMenuInWindow(menu); });
  for (const menu of menus) {
    menu.addEventListener('toggle', () => keepMenuInWindow(menu));
    menu.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menu.open) return;
      event.stopPropagation();
      menu.open = false;
      menu.querySelector('summary').focus();
    });
  }
  elementById('hdrBusy').onclick = event => { if (event.target.closest('[data-go-home]')) setView('home'); };
}
