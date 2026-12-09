'use strict';
// Session Observer dashboard — Screens, the view: a live picture of the window each running agent works in, as a
// virtual machine manager shows its machines, or the text its terminal shows. A tile brings that window to the front
// (Focus); a session's name opens it on its Route. Pictures and text are not in the HTML: features/screens/controls.js
// fetches them and puts them in, so a redraw of the view keeps the ones it has.
const SCREEN_MODES = ['picture', 'text'];

// the running sessions whose window the server can picture, as Home filters them (agent, search), what needs you first;
// none in a dashboard opened from another machine, as the server pictures windows only for its own
function screenSessions() {
  if (isRemoteDashboard()) return [];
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
        <img data-screen-picture="${id}" alt=""><pre class="scr-text" data-screen-text="${id}" hidden></pre>
        <span class="scr-note" data-screen-note="${id}">${escapeHtml(TEXT.screens.loading)}</span><span class="scr-shared" data-screen-shared="${id}" hidden></span>
        <span class="scr-focus">${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}</span></button></li>`;
}

// Picture | Text: how every tile shows its window
function screenModeSwitchHtml() {
  return `<span class="useg scr-mode" role="group" aria-label="${escapeHtml(TEXT.screens.modeLabel)}">${SCREEN_MODES.map(mode =>
    `<button type="button" data-screen-mode="${mode}" class="${screenMode === mode ? 'cur' : ''}" aria-pressed="${screenMode === mode}">${escapeHtml(TEXT.screens.mode[mode])}</button>`).join('')}</span>`;
}

// the text of a console as HTML: runs of text in the console's 16 colors (t-f<foreground> t-b<background>), and its
// cursor. screen: { cols, rows, cursor: [character, row] | null, lines: [[[text, colors], …], …] } (GET /api/sessions/<id>/text)
function screenTextHtml(screen) {
  const [cursorX, cursorY] = screen.cursor || [-1, -1];
  const runHtml = (text, colors, extra = '') => {
    const foreground = colors & 15, background = colors >> 4;
    const classes = [foreground !== 7 && `t-f${foreground}`, background !== 0 && `t-b${background}`, extra].filter(Boolean).join(' ');
    return classes ? `<span class="${classes}">${escapeHtml(text)}</span>` : escapeHtml(text);
  };
  return (screen.lines || []).map((runs, y) => {
    let x = 0;
    return runs.map(([text, colors]) => {
      const start = x, chars = [...text];
      x += chars.length;
      if (y !== cursorY || cursorX < start || cursorX >= x) return runHtml(text, colors);
      const at = cursorX - start;
      return runHtml(chars.slice(0, at).join(''), colors) + runHtml(chars[at], colors, 't-cur') + runHtml(chars.slice(at + 1).join(''), colors);
    }).join('').replace(/\s+$/, '');
  }).join('\n');
}

function screensViewHtml() {
  const shown = screenSessions();
  const body = shown.length
    ? `<ul class="scr-grid">${shown.map(screenTileHtml).join('')}</ul>`
    : `<p class="scr-empty muted">${escapeHtml(isRemoteDashboard() ? TEXT.screens.remote : TEXT.screens.empty)}</p>`;
  return `<div class="screens"><div class="home-heading"><h2>${escapeHtml(TEXT.views.screens)}</h2><span class="muted">${shown.length}</span>${screenModeSwitchHtml()}</div>
    <p class="muted scr-intro">${escapeHtml(TEXT.screens.intro)}</p>${body}</div>`;
}
