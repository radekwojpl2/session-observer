'use strict';
// Session Observer dashboard — Screens, the view: a live picture of the window each running agent works in, as a
// virtual machine manager shows its machines. A picture brings that window to the front (Focus); a session's name opens
// it on its Route. The pictures are not in the HTML: features/screens/controls.js fetches them and puts them in, so a
// redraw of the view keeps the ones it has.

// the running sessions whose window the server can picture, as Home filters them (agent, search), what needs you first
function screenSessions() {
  return homeMatchingSessions().filter(session => session.canPicture).sort(byActivityThenRecent);
}

function screenTileHtml(session) {
  const activity = sessionActivity(session), name = homeSessionName(session), id = escapeHtml(session.id);
  return `<li class="scr-tile act-${activity}">
      <div class="scr-head"><span class="${HOME_DOT[activity]}"></span>
        <button class="scr-name" type="button" ${openAttributes(session)}><span class="hname">${escapeHtml(name)}</span></button>${homeAgentTag(session)}
        <span class="muted scr-path" title="${escapeHtml(session.cwd || '')}">${escapeHtml(baseName(session.cwd) || '')}</span>
        <span class="scr-state">${escapeHtml(TEXT.sessionState[activity])}</span></div>
      <button class="scr-shot" type="button" data-focus-session="${id}" title="${escapeHtml(TEXT.home.focusTitle)}" aria-label="${escapeHtml(TEXT.screens.focus(name))}">
        <img data-screen-picture="${id}" alt=""><span class="scr-note" data-screen-note="${id}">${escapeHtml(TEXT.screens.loading)}</span><span class="scr-shared" data-screen-shared="${id}" hidden></span>
        <span class="scr-focus">${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}</span></button></li>`;
}

function screensViewHtml() {
  const shown = screenSessions();
  const body = shown.length
    ? `<ul class="scr-grid">${shown.map(screenTileHtml).join('')}</ul>`
    : `<p class="scr-empty muted">${escapeHtml(TEXT.screens.empty)}</p>`;
  return `<div class="screens"><div class="home-heading"><h2>${escapeHtml(TEXT.views.screens)}</h2><span class="muted">${shown.length}</span></div>
    <p class="muted scr-intro">${escapeHtml(TEXT.screens.intro)}</p>${body}</div>`;
}
