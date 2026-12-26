'use strict';
// Session Observer dashboard — page helpers: elements, the stage box, storage, and animations kept in phase.
const elementById = /** @type {FindElement} */ ((/** @type {string} */ id) => document.getElementById(id));
// the box the Route, Chat and Context views draw into
const viewBox = () => elementById('alt');

// what an event happened on, when it is of that kind; null when it is not (the document is no element, say)
/** @type {<Kind extends Node>(event: Event, kind: { new (): Kind }) => Kind | null} */
const targetOf = ({ target }, kind) => (target instanceof kind ? target : null);
// the closest element around what an event happened on that matches a selector, or null
/** @type {(event: Event, selector: string) => HTMLElement | null} */
const closestTo = (event, selector) => targetOf(event, Element)?.closest(selector) ?? null;
// the same for an element of one kind, whose own properties are used. An element of another kind gives null: check that
// everything the selector finds is of that kind
/** @type {<Kind extends HTMLElement>(event: Event, selector: string, kind: { new (): Kind }) => Kind | null} */
function closestOfKind(event, selector, kind) {
  const found = closestTo(event, selector);
  return found instanceof kind ? found : null;
}
// the field an event happened on: it has a value
/** @type {(event: Event) => HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null} */
const fieldOf = event => targetOf(event, HTMLInputElement) ?? targetOf(event, HTMLTextAreaElement) ?? targetOf(event, HTMLSelectElement);
// an attribute the page's own HTML gives the element: dataOf(row, 'id') reads its `data-id`
/** @type {(element: HTMLElement | SVGElement, name: string) => string} */
const dataOf = (element, name) => element.dataset[name] ?? '';

// localStorage that never throws (private windows, blocked storage)
const storage = {
  /**
  * @template [Fallback=undefined]
  * @param {string} key
  * @param {Fallback} [fallback]
  * @returns {string | Fallback}
  */
  get(key, fallback) { try { return localStorage.getItem(key) ?? /** @type {Fallback} */ (fallback); } catch { return /** @type {Fallback} */ (fallback); } },
  /** @type {(key: string, value: string) => void} */
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } },
};
// the keys the page's settings are saved under; each is read in one file and written in another. (The language's key
// is LANGUAGE_STORAGE_KEY in i18n.js, which loads before this file.)
const SETTING_KEYS = {
  theme: 'so.theme', glass: 'so.glass', layout: 'so.layout', range: 'so.range', detailSections: 'so.dsec',
  agent: 'so.agent', project: 'so.project', contextRange: 'so.ctxMode', contextOrder: 'so.ctxOrder', contextBookkeeping: 'so.ctxMeta',
  alerts: 'so.notify', sessionOrder: 'so.sessOrder', detailWidth: 'so.detailW', detailSize: 'so.detailSize',
  sessionsWidth: 'so.sessionsW', sessionsHidden: 'so.sessionsHidden',
  compare: 'so.compare', compareWide: 'so.compareWide', compareTab: 'so.compareTab', compareDiffOnly: 'so.compareDiffOnly',
  reportsSeen: 'so.reportsSeen', analyzeProfiles: 'so.anProfiles', analyzeProfile: 'so.anProfile',
  sessionView: 'so.sessionView', usagePeriod: 'so.usagePeriod', usageGrouping: 'so.usageGroup', usageMeasure: 'so.usageMeasure',
  missionControlMode: 'so.missionControlMode', homeCollapsed: 'so.homeCollapsed', homeProjectsCollapsed: 'so.homeProjects', homeSpan: 'so.homeSpan', hiddenViews: 'so.hiddenViews',
  changesList: 'so.changesList', processes: 'so.processes', versionSeen: 'so.versionSeen',
};

// CSS animations restart when their element is re-rendered: this placeholder becomes a negative delay that keeps
// them in phase across renders
const ANIMATION_PHASE = '__D__';
const ANIMATION_PERIOD_MS = 1400;
/** @type {(html: string, now: number) => string} */
const withAnimationPhase = (html, now) => html.replaceAll(ANIMATION_PHASE, `-${Math.round(now % ANIMATION_PERIOD_MS)}ms`);

// a view with nothing to show yet, or that cannot be read: its usual header, then what is the matter. meta: the grey line
// over the title; place: the folder or file it is about
/**
 * @param {unknown} text
 * @param {{ meta?: string, title?: string, place?: string | null | undefined }} [about]
 */
const viewMessageHtml = (text, { meta = '', title = '', place = '' } = {}) => '<div class="ctxv">'
  + (title ? `<header class="vhead"><div class="vhead-main"><div class="vhead-meta">${escapeHtml(meta)}</div><h2 class="vhead-title">${escapeHtml(title)}</h2></div></header>` : '')
  + `<div class="vempty" role="status"><p>${escapeHtml(text)}</p>${place ? `<code>${escapeHtml(place)}</code>` : ''}</div></div>`;

// a select keeps a stored value only when it is one of its options
/**
 * @template {string | number} Value
 * @param {string} id
 * @param {Value} value
 * @param {Value} fallback
 */
function setSelectValue(id, value, fallback) {
  const select = /** @type {HTMLSelectElement} */ (elementById(id));
  select.value = String(value);
  if (select.value) return value;
  select.value = String(fallback);
  return fallback;
}

// opened from another machine (OBSERVER_HOST with a token): what acts on this machine's windows is not for it
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const isRemoteDashboard = () => !LOOPBACK_HOSTS.has(location.hostname);
