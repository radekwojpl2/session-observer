'use strict';
// Session Observer dashboard — the Limits view: a card for each agent, and in it a bar for each usage limit it reported,
// with its reset time, its age and where it is from. What is not known is n/a with the reason, never 0%.

// how long until then: "2h 10m", or "3d 4h" from a day on
/** @param {string} time */
function timeUntil(time) {
  const ms = Math.max(MINUTE, Date.parse(time) - Date.now());
  if (ms >= DAY) return `${Math.floor(ms / DAY)}${UNITS.d} ${Math.floor(ms % DAY / HOUR)}${UNITS.h}`;
  return ms >= HOUR ? formatDuration(ms) : `${Math.floor(ms / MINUTE)}${UNITS.m}`;
}

/** @param {string} time */
const limitTime = time => new Date(time).toLocaleString(TIME_LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// "resets in 2h 10m", with the time on hover; nothing when the agent gave no time
/** @param {UsageLimit} limit */
const limitResetHtml = limit => (limit.resetsAt
  ? `<span title="${escapeHtml(limitTime(limit.resetsAt))}">${escapeHtml(isLimitReset(limit) ? TEXT.limits.wasReset : TEXT.limits.resetsIn(timeUntil(limit.resetsAt)))}</span>` : '');

/** @param {number} percent */
const limitPercent = percent => `${localizeDecimal(String(Math.round(percent * 10) / 10))}%`;

/** @param {UsageLimit} limit */
function limitLevel({ usedPercent, reached }) {
  if (reached || (usedPercent ?? 0) >= LIMIT_ALMOST_OUT) return ' out';
  return (usedPercent ?? 0) >= LIMIT_NEARLY_FULL ? ' near' : '';
}

// "93% used · resets in 2h 10m", for the line on Home and an alert; "Reached" in place of an unknown percentage
/** @param {UsageLimit} limit */
function limitStateText(limit) {
  const used = limit.usedPercent === null ? '' : TEXT.limits.used(limitPercent(limit.usedPercent));
  return [limit.reached ? TEXT.limits.reached : '', used, limit.resetsAt ? TEXT.limits.resetsIn(timeUntil(limit.resetsAt)) : ''].filter(Boolean).join(' · ');
}

// Home's one line: the limit that presses most, and how many more there are. A click opens Limits
function limitsHomeLineHtml() {
  const [first, ...rest] = pressingLimits();
  if (!first) return '';
  return `<section class="hsec hmaybes" data-item="limits"><button class="hmaybe" type="button" data-home-limits title="${escapeHtml(TEXT.limits.open)}">
      ${iconSvg('limits')}<span><b>${escapeHtml(agentName(first.agent))}</b> · ${escapeHtml(limitName(first.id))} · ${escapeHtml(limitStateText(first))}</span>
      <span class="hmaybe-when">${rest.length ? escapeHtml(TEXT.leftBehind.more(rest.length)) : ''}</span>${HOME_OPEN_SVG}</button></section>`;
}

/** @param {UsageLimit} limit */
function limitRowHtml(limit) {
  const text = TEXT.limits, reset = isLimitReset(limit), used = reset ? null : limit.usedPercent, reached = limit.reached && !reset;
  const name = limitName(limit.id), value = used === null ? text.na : text.used(limitPercent(used));
  const why = reset ? text.newValueLater : used === null && !reached ? text.noPercent : '';
  const bar = used === null ? '<div class="lim-bar none" aria-hidden="true"></div>'
    : `<div class="lim-bar" role="progressbar" aria-label="${escapeHtml(name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(used))}"><i style="width:${Math.min(100, used)}%"></i></div>`;
  const state = reset ? text.notCurrent : reached ? text.reached : '';
  return `<div class="lim${reset ? '' : limitLevel(limit)}" data-item="${escapeHtml(`${limit.provider} ${limit.id}`)}">
      <div class="lim-top"><b>${escapeHtml(name)}</b>${state ? `<span class="lim-state">${escapeHtml(state)}</span>` : ''}<span class="lim-used">${escapeHtml(value)}</span></div>
      ${bar}
      <div class="lim-foot">${limitResetHtml(limit)}<span title="${escapeHtml(limitTime(limit.readAt))}">${escapeHtml(text.read(formatAgoByMinute(limit.readAt), text.sources[limit.source]))}</span></div>
      ${why ? `<p class="lim-why">${escapeHtml(why)}</p>` : ''}</div>`;
}

// when the agent reports its limits: why there are none
/** @param {string} agent */
function limitsNote(agent) {
  /** @type {Record<string, string>} */
  const notes = TEXT.limits.notes;
  return notes[AGENTS.get(agent)?.limitsNoteKey || ''] || '';
}

/** @param {LimitsReadFailure} failure */
function readFailureText({ kind, message }) {
  const text = TEXT.limits.readNow;
  return kind === 'failed' ? text.failed(message) : text.failures[kind];
}

// the button, where Read now is on; a page on another machine cannot use it
/** @param {LimitsCard} card */
function readNowButtonHtml({ agent, readNow }) {
  if (!readNow?.on || isRemoteDashboard()) return '';
  const text = TEXT.limits.readNow, busy = limitsView.reading.has(agent);
  return `<button type="button" class="lim-read" data-limits-read="${escapeHtml(agent)}" title="${escapeHtml(text.does[readNow.kind](readNow.target))}"${busy ? ' disabled' : ''}>${escapeHtml(busy ? text.reading : text.button)}</button>`;
}

// Settings → Limits: for each agent that can be asked, what a click does, and the switch
/** @param {LimitsAgent} each */
function readNowSettingHtml({ agent, readNow }) {
  if (!readNow) return '';
  const text = TEXT.limits.readNow, id = `readNowKey-${agent}`;
  const key = readNow.kind === 'address' ? `<label class="lim-key" for="${id}"><span>${escapeHtml(text.keyVariable)}</span><input id="${id}" data-read-now-key="${escapeHtml(agent)}" spellcheck="false" autocomplete="off" placeholder="${escapeHtml(readNow.keyVariableExample)}" value="${escapeHtml(readNow.keyVariable)}"></label>
      <p class="muted stg-note">${escapeHtml(text.keyNote)}</p>` : '';
  return `<section><label class="lim-switch"><b>${escapeHtml(agentName(agent))}</b><input type="checkbox" class="hswitch-box" id="readNow-${escapeHtml(agent)}" data-read-now="${escapeHtml(agent)}"${readNow.on ? ' checked' : ''}><span class="hswitch" aria-hidden="true"></span></label>
      <p class="muted stg-note">${escapeHtml(text.does[readNow.kind](readNow.target))}</p>${key}</section>`;
}

function renderLimitsSettings() {
  const dialog = elementById('limitsSettings');
  if (!dialog.open) return;
  const text = TEXT.limits.readNow, close = TEXT.modelSettings.close, remote = isRemoteDashboard();
  const rows = (limitsView.agents || []).map(readNowSettingHtml).join('') || `<p class="muted">${escapeHtml(limitsView.agents ? text.none : TEXT.limits.loading)}</p>`;
  const focused = document.activeElement?.id;
  dialog.innerHTML = `<div class="kbody stg"><div class="khead"><h2>${escapeHtml(TEXT.views.limits)}</h2><button type="button" class="kclose" data-close-limits aria-label="${escapeHtml(close)}" title="${escapeHtml(close)} (Esc)">${iconSvg('close')}</button></div>
    <p class="stg-note">${escapeHtml(text.intro)}</p>${remote ? `<p class="mdl-warn">${escapeHtml(TEXT.modelSettings.onlyHere)}</p>` : ''}
    <fieldset class="lim-settings"${remote ? ' disabled' : ''}>${rows}</fieldset>
    ${limitsView.settingsError ? `<p class="stg-result bad" role="status">${escapeHtml(TEXT.modelSettings.saveFailed(limitsView.settingsError))}</p>` : ''}</div>`;
  if (focused) document.getElementById(focused)?.focus();
}

/** @param {LimitsCard} card */
function limitsCardHtml(card) {
  const { agent, setup, providers } = card, failure = limitsView.failures.get(agent);
  const text = TEXT.limits;
  const body = providers.map(({ provider, limits }) => `<h4 class="lim-provider">${escapeHtml(limitProviderName(provider))}</h4>${limits.map(limitRowHtml).join('')}`).join('')
    || `<div class="lim-none"><b>${escapeHtml(text.na)}</b> ${escapeHtml(limitsNote(agent))}</div>`;
  const hint = setup ? `<div class="lim-setup">${escapeHtml(text.setup)} <code class="mono">${escapeHtml(setup)}</code></div>` : '';
  return `<section class="ucard vtile lim-card" data-item="${escapeHtml(agent)}"><div class="uh"><h3 class="ut">${escapeHtml(agentName(agent))}</h3>${readNowButtonHtml(card)}</div>${failure ? `<p class="lim-failed" role="status">${escapeHtml(readFailureText(failure))}</p>` : ''}${body}${hint}</section>`;
}

function limitsBodyHtml() {
  const text = TEXT.limits, { limits, error } = limitsView;
  if (!limits) return noneHtml(error ? text.cantLoad(error) : text.loading);
  return (limits.length ? '' : `<p class="lim-empty">${escapeHtml(text.empty)}</p>`) + `<div class="lim-cards">${limitsCards().map(limitsCardHtml).join('')}</div>`;
}

const limitsViewHtml = () => `<div class="usage limpage"><header class="vhead"><div class="vhead-main"><h2 class="vhead-title">${escapeHtml(TEXT.views.limits)}</h2></div>
      <div class="vhead-sub ulead">${escapeHtml(TEXT.limits.lead)}</div></header><div class="ubody">${limitsBodyHtml()}</div></div>`;
