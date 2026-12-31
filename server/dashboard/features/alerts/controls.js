'use strict';
// Session Observer dashboard — alerts: the Notify menu in the header, and the desktop notifications it turns on.
// A notification shows only while the dashboard window is not focused; a click on it opens the session (a context alert:
// the turn whose model step pushed the context over, at that step).
const ALERT_BODY_MAX = 160;
// the app icon (docs/brand/icon-eye/icon-eye-256.png) as a PNG file: Windows toasts don't draw SVG or data: icons
const ALERT_ICON = 'dashboard/icon.png';
const notificationsSupported = () => typeof Notification === 'function';

// a context alert: "Context past 75% · <session>", and its size and the step's jump
/**
 * @param {DashboardSession} session
 * @param {ContextCrossing} crossing
 */
function contextAlertNotification(session, crossing) {
  const size = TEXT.ofPct(formatCompactNumber(crossing.tokens), formatCompactNumber(crossing.window), Math.round(crossing.pct * 100));
  return {
    title: TEXT.contextAlerts.title(homeSessionName(session), Math.round(crossing.threshold * 100)),
    body: /** @type {number} */ (crossing.change) > 0 ? TEXT.contextAlerts.bodyJump(size, signedTokens(/** @type {number} */ (crossing.change))) : TEXT.contextAlerts.body(size),
  };
}

// opens the session, and in it the turn whose model step pushed the context over, at that step
/**
 * @param {string} sessionId
 * @param {number} seq
 */
async function openContextCrossing(sessionId, seq) {
  if (isWorkspaceView(state.view) || state.view === 'overview') openSessionView('route', sessionId);
  if (state.scope !== sessionId) await selectScope(sessionId);
  selectTurnOfSeq(seq);
  viewNeedsDrawing = true;
}

/** @param {DashboardAlert} alert */
function alertNotification(alert) {
  const name = homeSessionName(alert.session);
  if (alert.kind === 'done') return { title: TEXT.alerts.done(name), body: TEXT.alerts.doneBody };
  if (alert.kind === 'context') return contextAlertNotification(alert.session, alert.crossing);
  const body = alert.waits.map(wait => waitTitle(wait) + (wait.text ? ': ' + shorten(wait.text, ALERT_BODY_MAX) : '')).join('\n');
  return { title: TEXT.alerts.needsYou(name), body };
}

/** @param {DashboardAlert} alert */
function showAlert(alert) {
  const { title, body } = alertNotification(alert);
  try {
    // one notification per session (and one for its context): a newer one replaces the older
    const tag = (alert.kind === 'context' ? 'so-ctx-' : 'so-') + alert.session.id;
    const notification = new Notification(title, { body, icon: ALERT_ICON, tag, renotify: true, requireInteraction: alert.kind === 'needsYou' });
    notification.onclick = () => {
      window.focus();
      notification.close();
      if (!state.sessions.has(alert.session.id)) return;
      if (alert.kind === 'context') return void openContextCrossing(alert.session.id, alert.crossing.seq);
      openSessionView('route', alert.session.id);
      void selectScope(alert.session.id);
    };
  } catch { /* the browser refused */ }
}

// a usage limit; a click opens Limits
/** @param {LimitAlert} alert */
function showLimitAlert({ limit, kind }) {
  try {
    // one notification for each limit: "reached" replaces "almost used up"
    const notification = new Notification(TEXT.limits.alerts[kind](agentName(limit.agent), limitName(limit.id)),
      { body: limitStateText(limit), icon: ALERT_ICON, tag: `so-limit-${limit.agent}-${limit.provider}-${limit.id}`, renotify: true });
    notification.onclick = () => {
      window.focus();
      notification.close();
      openLimitsView();
    };
  } catch { /* the browser refused */ }
}

// not while the page is in front of you: Home and the header already show it
const canAlert = () => alertMode !== 'off' && notificationsSupported() && Notification.permission === 'granted' && !document.hasFocus();

// called after the sessions change: alerts for what is new since the last call
function checkAlerts() {
  const due = newAlerts([...state.sessions.values()]);
  if (due.length && canAlert()) due.forEach(showAlert);
}

// the same after the usage limits change (features/limits)
function checkLimitAlerts() {
  const due = newLimitAlerts(limitsView.limits || []);
  if (due.length && canAlert()) due.forEach(showLimitAlert);
}

function renderAlertMenu() {
  const menu = elementById('notify');
  const blocked = notificationsSupported() && Notification.permission === 'denied';
  menu.innerHTML = ALERT_MODES.map(mode => `<option value="${mode}">${escapeHtml(TEXT.alerts.modes[mode])}</option>`).join('');
  menu.value = blocked ? 'off' : alertMode;
  menu.title = blocked ? TEXT.alerts.blocked : TEXT.alerts.title;
}

function initAlertControls() {
  const menu = elementById('notify');
  if (!notificationsSupported()) return menu.remove();
  renderAlertMenu();
  menu.onchange = async () => {
    alertMode = /** @type {AlertMode} */ (menu.value);
    // the browser asks once, on this click; a refusal leaves alerts off
    if (alertMode !== 'off' && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch { /* ignore */ }
    }
    if (Notification.permission === 'denied') alertMode = 'off';
    storage.set(SETTING_KEYS.alerts, alertMode);
    renderAlertMenu();
  };
}
