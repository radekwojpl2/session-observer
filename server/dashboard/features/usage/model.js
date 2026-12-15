'use strict';
// Session Observer dashboard — Usage, its data: what the sessions cost and used, day by day in this browser's time
// zone, from GET /api/usage. Each day comes per session and model; this groups them by agent, model or project, and
// follows the agent filter and the search as Home does. Only the loaded sessions count: a day before the oldest
// loaded day folder (state.history.loadedFrom) can miss sessions.
const USAGE_PERIODS = [7, 14, 30, 90]; // days, today included
const USAGE_GROUPINGS = ['agent', 'model', 'project'];
const USAGE_MEASURES = ['cost', 'tokens'];
const USAGE_SERIES_MAX = 7; // groups with a colour of their own in the chart; the rest fold into "Other"
const USAGE_REFRESH_MS = 5000; // at most one reload this often while sessions work
const USAGE_TOP_SESSIONS = 10;
const OTHER_GROUP = '\u0000other';

const usageView = {
  period: USAGE_PERIODS.includes(Number(storage.get(SETTING_KEYS.usagePeriod))) ? Number(storage.get(SETTING_KEYS.usagePeriod)) : 30,
  grouping: USAGE_GROUPINGS.includes(storage.get(SETTING_KEYS.usageGrouping)) ? storage.get(SETTING_KEYS.usageGrouping) : 'agent',
  measure: USAGE_MEASURES.includes(storage.get(SETTING_KEYS.usageMeasure)) ? storage.get(SETTING_KEYS.usageMeasure) : 'cost',
  answer: null,      // the last answer of /api/usage
  error: null,
  loading: false,
  stale: true,       // the sessions changed since the last load
  lastLoadAt: 0,
  timer: 0,
  midnightTimer: 0, // reloads when the local day changes, so the period moves on with it
};

// ---- local days: "YYYY-MM-DD" in this browser's time zone
const browserTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
const localDayOf = date => `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;

// the period's days, oldest first (from local noons, so a daylight-saving change never skips or repeats one)
function periodDays(period, now = new Date()) {
  const days = [];
  for (let back = period - 1; back >= 0; back--) days.push(localDayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12)));
  return days;
}

// "Dec 8" in the dashboard's language
function formatUsageDay(day, withWeekday = false) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12).toLocaleDateString(TIME_LOCALE, { month: 'short', day: 'numeric', ...(withWeekday && { weekday: 'short' }) });
}

// ---- loading
// the last answer covers the period's days as of now (false after a local midnight, or a new period)
function usageAnswerIsCurrent() {
  const days = periodDays(usageView.period), answer = usageView.answer;
  return !!answer && answer.from === days[0] && answer.to === days[days.length - 1];
}

// at the next local midnight, the period's days move on: load them if the view shows (otherwise showUsage does)
function scheduleUsageMidnight() {
  clearTimeout(usageView.midnightTimer);
  const now = new Date();
  const wait = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1) - now;
  usageView.midnightTimer = setTimeout(() => { if (state.view === 'usage') showUsage(); }, wait);
}

async function loadUsage() {
  clearTimeout(usageView.timer);
  usageView.timer = 0;
  if (usageView.loading) { usageView.stale = true; return; }
  const days = periodDays(usageView.period);
  const query = new URLSearchParams({ from: days[0], to: days[days.length - 1], tz: browserTimeZone() });
  usageView.loading = true;
  usageView.stale = false;
  usageView.lastLoadAt = Date.now();
  try {
    const response = await fetch('/api/usage?' + query);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || response.status);
    usageView.answer = body;
    usageView.error = null;
  } catch (error) {
    usageView.error = error.message;
  }
  usageView.loading = false;
  scheduleUsageMidnight();
  markViewDirty();
  // the period changed while loading: its days now, not after the throttle; sessions changed: throttled
  if (!usageView.error && state.view === 'usage' && !usageAnswerIsCurrent()) void loadUsage();
  else if (usageView.stale) requestUsage();
}

// the sessions changed (app/data.js): reload while the view shows and the page is not frozen, at most every
// USAGE_REFRESH_MS; otherwise when it opens or the page resumes
function requestUsage() {
  usageView.stale = true;
  if (state.view !== 'usage' || state.frozen || usageView.timer) return;
  const wait = Math.max(0, usageView.lastLoadAt + USAGE_REFRESH_MS - Date.now());
  usageView.timer = setTimeout(() => void loadUsage(), wait);
}

// the view opened, or its period changed: load now unless the answer is fresh and for the same days
function showUsage() {
  if (usageView.stale || !usageAnswerIsCurrent()) void loadUsage();
}

// ---- grouping
const USAGE_FIELDS = ['usd', 'unpriced', 'steps', 'input', 'output', 'cache_read', 'cache_write'];
const newUsageTotals = () => ({ usd: 0, unpriced: 0, steps: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, prompts: 0, sessions: new Set() });
const totalTokens = usage => usage.input + usage.output + usage.cache_read + usage.cache_write;
const usageValue = usage => (usageView.measure === 'cost' ? usage.usd : totalTokens(usage));
const formatUsageValue = value => (usageView.measure === 'cost' ? formatUsd(value) : formatCompactNumber(value));

function addToTotals(totals, usage, sessionId) {
  for (const field of USAGE_FIELDS) totals[field] += usage[field] || 0;
  totals.sessions.add(sessionId);
}

// the session matches the agent filter and the search (as on Home)
function usageSessionShown(session) {
  if (!isAgentShown(session.agent || DEFAULT_AGENT)) return false;
  const search = state.searchText;
  return !search || [session.agentType, session.title, session.firstPrompt, session.cwd, session.id].join(' ').toLowerCase().includes(search);
}

// a group's key and how it is named, for one session's model
function usageGroupOf(grouping, session, model) {
  if (grouping === 'agent') return agentKey(session.agent);
  if (grouping === 'model') return model;
  return projectKey(session.cwd);
}

function usageGroupLabel(grouping, key) {
  if (key === OTHER_GROUP) return TEXT.usage.other;
  if (grouping === 'agent') return agentName(key);
  if (grouping === 'project') return key ? baseName(key) : TEXT.noProject;
  return key === '?' ? TEXT.usage.unknownModel : key;
}

// Colours for the model and project groups: the series slots in a fixed order, and a group keeps its slot while the
// page is open, so changing the period or a filter never repaints a group that stays. (Agents have their own colours.)
const usageSlotByKey = new Map();
function usageColorSlots(keys) {
  const slots = new Map(), taken = new Set();
  for (const key of keys) {
    const slot = usageSlotByKey.get(key);
    if (slot !== undefined && !taken.has(slot)) { slots.set(key, slot); taken.add(slot); }
  }
  for (const key of keys) {
    if (slots.has(key)) continue;
    let slot = 0;
    while (taken.has(slot)) slot++;
    slots.set(key, slot);
    taken.add(slot);
    usageSlotByKey.set(key, slot);
  }
  return slots;
}

// every list one grouping makes: [{ key, label, totals }], the largest first; a group with neither cost nor tokens
// (Claude Code's "<synthetic>" replies) is left out
function groupTotals(rows, grouping) {
  const groups = new Map();
  for (const row of rows) {
    const key = usageGroupOf(grouping, row.sessionInfo, row.model);
    if (!groups.has(key)) groups.set(key, { key, label: usageGroupLabel(grouping, key), totals: newUsageTotals() });
    addToTotals(groups.get(key).totals, row.usage, row.session);
  }
  return [...groups.values()].filter(group => group.totals.usd > 0 || totalTokens(group.totals) > 0 || group.totals.unpriced > 0).sort((a, b) => usageValue(b.totals) - usageValue(a.totals) || a.label.localeCompare(b.label));
}

// The view's numbers, from the last answer: the days, the chart's series per day, the totals, and the lists.
function usageSummary() {
  const answer = usageView.answer;
  if (!answer) return null;
  const days = periodDays(usageView.period).filter(day => day >= answer.from && day <= answer.to);
  // one row per day, session and model, for the sessions shown
  const rows = [];
  const promptsByDay = new Map(), sessionsByDay = new Map();
  for (const day of answer.days) {
    const session = state.sessions.get(day.session);
    if (!session || !usageSessionShown(session)) continue;
    promptsByDay.set(day.day, (promptsByDay.get(day.day) || 0) + day.prompts);
    if (!sessionsByDay.has(day.day)) sessionsByDay.set(day.day, new Set());
    sessionsByDay.get(day.day).add(day.session);
    for (const [model, usage] of Object.entries(day.models)) rows.push({ day: day.day, session: day.session, sessionInfo: session, model, usage });
  }

  const totals = newUsageTotals();
  for (const row of rows) addToTotals(totals, row.usage, row.session);
  totals.prompts = [...promptsByDay.values()].reduce((sum, prompts) => sum + prompts, 0);

  // the chart: the largest groups with a colour each, the rest as "Other"
  const grouping = usageView.grouping;
  const groups = groupTotals(rows, grouping).filter(group => usageValue(group.totals) > 0);
  const series = groups.length > USAGE_SERIES_MAX ? groups.slice(0, USAGE_SERIES_MAX) : groups; // one colour each: --u-1 … --u-7
  const seriesKeys = new Set(series.map(group => group.key));
  const slots = grouping === 'agent' ? new Map() : usageColorSlots(series.map(group => group.key));
  if (series.length < groups.length) series.push({ key: OTHER_GROUP, label: TEXT.usage.other, totals: null });
  const perDay = new Map(days.map(day => [day, { day, total: newUsageTotals(), bySeries: new Map() }]));
  for (const row of rows) {
    const entry = perDay.get(row.day);
    if (!entry) continue;
    addToTotals(entry.total, row.usage, row.session);
    const group = usageGroupOf(grouping, row.sessionInfo, row.model);
    const key = seriesKeys.has(group) ? group : OTHER_GROUP;
    if (!entry.bySeries.has(key)) entry.bySeries.set(key, newUsageTotals());
    addToTotals(entry.bySeries.get(key), row.usage, row.session);
  }
  for (const entry of perDay.values()) entry.total.prompts = promptsByDay.get(entry.day) || 0;

  // the sessions that cost or used the most
  const bySession = new Map();
  for (const row of rows) {
    if (!bySession.has(row.session)) bySession.set(row.session, { session: row.sessionInfo, totals: newUsageTotals() });
    addToTotals(bySession.get(row.session).totals, row.usage, row.session);
  }
  const topSessions = [...bySession.values()].sort((a, b) => usageValue(b.totals) - usageValue(a.totals)).slice(0, USAGE_TOP_SESSIONS);

  const activeDays = [...perDay.values()].filter(entry => entry.total.steps > 0);
  const busiest = activeDays.reduce((best, entry) => (!best || usageValue(entry.total) > usageValue(best.total) ? entry : best), null);
  const loadedFrom = state.history.loadedFrom;
  return {
    days, perDay: days.map(day => perDay.get(day)), series, slots, totals, activeDays: activeDays.length, busiest,
    sessionCount: totals.sessions.size, topSessions,
    lists: Object.fromEntries(USAGE_GROUPINGS.map(by => [by, groupTotals(rows, by)])),
    // days before the oldest loaded day folder can miss sessions (the folders are UTC days)
    partialBefore: loadedFrom && state.history.olderDays && days[0] < loadedFrom ? loadedFrom : null,
  };
}
