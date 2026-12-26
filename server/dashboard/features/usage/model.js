'use strict';
// Session Observer dashboard — Usage, its data: what the sessions cost and used, day by day in this browser's time
// zone, from GET /api/usage. Each day comes per session and model; this groups them by agent, model, project or topic
// (the session's tags, features/tags: a session with 2 tags gives half to each), and follows the agent filter and the
// search as Home does. The period before is loaded too: Topic compares the two. Only the loaded sessions count: a day before the oldest
// loaded day folder (state.history.loadedFrom) can miss sessions.
const USAGE_PERIODS = [7, 14, 30, 90]; // days, today included
const USAGE_GROUPINGS = ['agent', 'model', 'project', 'topic'];
const USAGE_LISTS = ['agent', 'model', 'project']; // the lists under the chart (Topic has its own card)
const UNTAGGED = ''; // Topic: a session with no tags yet
const USAGE_MEASURES = ['cost', 'tokens'];
const USAGE_SERIES_MAX = 7; // groups with a colour of their own in the chart; the rest fold into "Other"
const USAGE_REFRESH_MS = 5000; // at most one reload this often while sessions work
const USAGE_TOP_SESSIONS = 10;
const OTHER_GROUP = '\u0000other';

/** @type {UsageView} */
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

// the grouping shown: Topic only while tags show (the model is on), else by agent
const usageGrouping = () => (usageView.grouping === 'topic' && !tagsShown() ? 'agent' : usageView.grouping);
const usageGroupings = () => USAGE_GROUPINGS.filter(grouping => grouping !== 'topic' || tagsShown());

// ---- local days: "YYYY-MM-DD" in this browser's time zone
const browserTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
/** @param {Date} date */
const localDayOf = date => `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;

// the period's days, oldest first (from local noons, so a daylight-saving change never skips or repeats one)
/** @param {number} period */
function periodDays(period, now = new Date()) {
  const days = [];
  for (let back = period - 1; back >= 0; back--) days.push(localDayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12)));
  return days;
}

// "Dec 8" in the dashboard's language
/** @param {string} day */
function formatUsageDay(day, withWeekday = false) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12).toLocaleDateString(TIME_LOCALE, { month: 'short', day: 'numeric', ...(withWeekday && { weekday: 'short' }) });
}

// ---- loading
// the last answer covers the period's days as of now (false after a local midnight, or a new period)
function usageAnswerIsCurrent() {
  const days = periodDays(usageView.period * 2), answer = usageView.answer;
  return !!answer && answer.from === days[0] && answer.to === days[days.length - 1];
}

// at the next local midnight, the period's days move on: load them if the view shows (otherwise showUsage does)
function scheduleUsageMidnight() {
  clearTimeout(usageView.midnightTimer);
  const now = new Date();
  const wait = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime() - now.getTime();
  usageView.midnightTimer = setTimeout(() => { if (state.view === 'usage') showUsage(); }, wait);
}

async function loadUsage() {
  clearTimeout(usageView.timer);
  usageView.timer = 0;
  if (usageView.loading) { usageView.stale = true; return; }
  const days = periodDays(usageView.period * 2); // and the period before, for Topic's change
  const query = new URLSearchParams({ from: days[0], to: days[days.length - 1], tz: browserTimeZone() });
  usageView.loading = true;
  usageView.stale = false;
  usageView.lastLoadAt = Date.now();
  try {
    const response = await fetch('/api/usage?' + query);
    const body = /** @type {UsageAnswer & { error?: string }} */ (await response.json());
    if (!response.ok) throw new Error(String(body.error || response.status));
    usageView.answer = body;
    usageView.error = null;
  } catch (error) {
    usageView.error = /** @type {Error} */ (error).message;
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
/** @type {(keyof ModelUsage)[]} */
const USAGE_FIELDS = ['usd', 'unpriced', 'steps', 'input', 'output', 'cache_read', 'cache_write'];
/** @type {() => UsageTotals} */
const newUsageTotals = () => ({ usd: 0, unpriced: 0, steps: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, prompts: 0, sessions: new Set() });
/** @param {ModelUsage} usage */
const totalTokens = usage => usage.input + usage.output + usage.cache_read + usage.cache_write;
/** @param {ModelUsage} usage */
const usageValue = usage => (usageView.measure === 'cost' ? usage.usd : totalTokens(usage));
/** @param {number} value */
const formatUsageValue = value => (usageView.measure === 'cost' ? formatUsd(value) : formatCompactNumber(value));

// weight: the share of a session's usage that goes to a group (Topic: 1 / its tags)
/** @param {UsageTotals} totals @param {Partial<ModelUsage>} usage @param {string} sessionId */
function addToTotals(totals, usage, sessionId, weight = 1) {
  for (const field of USAGE_FIELDS) totals[field] += (usage[field] || 0) * weight;
  totals.sessions.add(sessionId);
}

// the session matches the agent and project filters and the search (as on Home)
/** @param {DashboardSession} session */
function usageSessionShown(session) {
  if (!isAgentShown(session.agent || DEFAULT_AGENT) || !isProjectShown(session)) return false;
  return sessionMatchesSearch(session);
}

// a session's topics: its tags, each with its share, or no tag yet
/** @type {(session: DashboardSession) => [string, number][]} */
function topicsOf(session) {
  const tags = sessionTags(session);
  return tags.length ? tags.map(id => [id, 1 / tags.length]) : [[UNTAGGED, 1]];
}

// the groups one session's model goes to, each with its share: [[key, weight]] (one, but for Topic)
/** @type {(grouping: string, session: DashboardSession, model: string) => [string, number][]} */
function usageGroupsOf(grouping, session, model) {
  if (grouping === 'agent') return [[agentKey(session.agent), 1]];
  if (grouping === 'model') return [[model, 1]];
  if (grouping === 'topic') return topicsOf(session);
  return [[projectKey(session.cwd), 1]];
}

/** @param {string} grouping @param {string} key */
function usageGroupLabel(grouping, key) {
  if (key === OTHER_GROUP) return TEXT.usage.other;
  if (grouping === 'agent') return agentName(key);
  if (grouping === 'project') return key ? baseName(key) : TEXT.noProject;
  if (grouping === 'topic') return key === UNTAGGED ? TEXT.tags.untagged : tagLabel(key);
  return key === '?' ? TEXT.usage.unknownModel : key;
}

// Colours for the model and project groups: the series slots in a fixed order, and a group keeps its slot while the
// page is open, so changing the period or a filter never repaints a group that stays. (Agents have their own colours.)
/** @type {Map<string, number>} */
const usageSlotByKey = new Map();
/** @param {string[]} keys */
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
/** @param {UsageRow[]} rows @param {string} grouping */
function groupTotals(rows, grouping) {
  /** @type {Map<string, UsageGroup>} */
  const groups = new Map();
  for (const row of rows) {
    for (const [key, weight] of usageGroupsOf(grouping, row.sessionInfo, row.model)) {
      if (!groups.has(key)) groups.set(key, { key, label: usageGroupLabel(grouping, key), totals: newUsageTotals() });
      addToTotals(/** @type {UsageGroup} */ (groups.get(key)).totals, row.usage, row.session, weight);
    }
  }
  return [...groups.values()].filter(group => group.totals.usd > 0 || totalTokens(group.totals) > 0 || group.totals.unpriced > 0).sort((a, b) => usageValue(b.totals) - usageValue(a.totals) || a.label.localeCompare(b.label));
}

// The view's numbers, from the last answer: the days, the chart's series per day, the totals, and the lists.
function usageSummary() {
  const answer = usageView.answer;
  if (!answer) return null;
  const days = periodDays(usageView.period).filter(day => day >= answer.from && day <= answer.to);
  // one row per day, session and model, for the sessions shown (the period before only counts for Topic)
  /** @type {UsageRow[]} */
  const rows = [];
  const promptsByDay = new Map(), sessionsByDay = new Map();
  for (const day of answer.days) {
    const session = state.sessions.get(day.session);
    if (!session || !usageSessionShown(session) || day.day < days[0]) continue;
    promptsByDay.set(day.day, (promptsByDay.get(day.day) || 0) + day.prompts);
    if (!sessionsByDay.has(day.day)) sessionsByDay.set(day.day, new Set());
    sessionsByDay.get(day.day).add(day.session);
    for (const [model, usage] of Object.entries(day.models)) rows.push({ day: day.day, session: day.session, sessionInfo: session, model, usage });
  }

  const totals = newUsageTotals();
  for (const row of rows) addToTotals(totals, row.usage, row.session);
  totals.prompts = [...promptsByDay.values()].reduce((sum, prompts) => sum + prompts, 0);

  // the chart: the largest groups with a colour each, the rest as "Other"
  const grouping = usageGrouping();
  const groups = groupTotals(rows, grouping).filter(group => usageValue(group.totals) > 0);
  // one colour each: --u-1 … --u-7 (Topic: each tag its own, features/tags)
  /** @type {UsageSeries[]} */
  const series = groups.length > USAGE_SERIES_MAX && grouping !== 'topic' ? groups.slice(0, USAGE_SERIES_MAX) : groups;
  const seriesKeys = new Set(series.map(group => group.key));
  const slots = grouping === 'agent' || grouping === 'topic' ? new Map() : usageColorSlots(series.map(group => group.key));
  if (series.length < groups.length) series.push({ key: OTHER_GROUP, label: TEXT.usage.other, totals: null });
  /** @type {Map<string, UsageDayTotals>} */
  const perDay = new Map(days.map(day => [day, { day, total: newUsageTotals(), bySeries: new Map() }]));
  for (const row of rows) {
    const entry = perDay.get(row.day);
    if (!entry) continue;
    addToTotals(entry.total, row.usage, row.session);
    for (const [group, weight] of usageGroupsOf(grouping, row.sessionInfo, row.model)) {
      const key = seriesKeys.has(group) ? group : OTHER_GROUP;
      if (!entry.bySeries.has(key)) entry.bySeries.set(key, newUsageTotals());
      addToTotals(/** @type {UsageTotals} */ (entry.bySeries.get(key)), row.usage, row.session, weight);
    }
  }
  for (const entry of perDay.values()) entry.total.prompts = promptsByDay.get(entry.day) || 0;

  // the sessions that cost or used the most
  /** @type {Map<string, { session: DashboardSession, totals: UsageTotals }>} */
  const bySession = new Map();
  for (const row of rows) {
    if (!bySession.has(row.session)) bySession.set(row.session, { session: row.sessionInfo, totals: newUsageTotals() });
    addToTotals(/** @type {{ totals: UsageTotals }} */ (bySession.get(row.session)).totals, row.usage, row.session);
  }
  const topSessions = [...bySession.values()].sort((a, b) => usageValue(b.totals) - usageValue(a.totals)).slice(0, USAGE_TOP_SESSIONS);

  const activeDays = [...perDay.values()].filter(entry => entry.total.steps > 0);
  const busiest = activeDays.reduce((/** @type {UsageDayTotals | null} */ best, entry) => (!best || usageValue(entry.total) > usageValue(best.total) ? entry : best), null);
  const loadedFrom = state.history.loadedFrom;
  const firstDayShown = grouping === 'topic' ? periodDays(usageView.period * 2)[0] : days[0]; // Topic shows the period before too
  return {
    days, perDay: days.map(day => /** @type {UsageDayTotals} */ (perDay.get(day))), series, slots, totals, activeDays: activeDays.length, busiest,
    sessionCount: totals.sessions.size, topSessions,
    lists: Object.fromEntries(USAGE_LISTS.map(by => [by, groupTotals(rows, by)])),
    topics: grouping === 'topic' ? topicSummary(answer, days) : null,
    // days before the oldest loaded day folder can miss sessions (the folders are UTC days)
    partialBefore: loadedFrom && state.history.olderDays && firstDayShown < loadedFrom ? loadedFrom : null,
  };
}
// ---- Topic (features/tags): the share of prompts per tag in the period, against the period before
// prompts per topic on the days given, for the sessions shown: Map(tag id or UNTAGGED → prompts), each session's
// prompts split between its tags
/** @param {UsageAnswer} answer @param {string} fromDay @param {string} toDay */
function promptsByTopic(answer, fromDay, toDay) {
  /** @type {Map<string, number>} */
  const prompts = new Map();
  for (const day of answer.days) {
    if (day.day < fromDay || day.day > toDay || !day.prompts) continue;
    const session = state.sessions.get(day.session);
    if (!session || !usageSessionShown(session)) continue;
    for (const [key, weight] of topicsOf(session)) prompts.set(key, (prompts.get(key) || 0) + day.prompts * weight);
  }
  return prompts;
}

// { spokes: [{ id, share, before }], rows: [{ id, prompts, share, change }], untagged, period: [first, last],
//   before: [first, last] }: shares of the tagged prompts (other included, so they add up to 100 %); the radar's
// spokes are the built-in tags not hidden, always the same; By topic lists every tag, other last
/** @param {UsageAnswer} answer @param {string[]} days */
function topicSummary(answer, days) {
  const first = days[0], last = days[days.length - 1];
  const beforeDays = periodDays(usageView.period * 2).slice(0, usageView.period);
  const now = promptsByTopic(answer, first, last), before = promptsByTopic(answer, beforeDays[0], beforeDays[beforeDays.length - 1]);
  /** @param {Map<string, number>} prompts */
  const taggedTotal = prompts => [...prompts].reduce((sum, [key, value]) => sum + (key === UNTAGGED ? 0 : value), 0);
  const totalNow = taggedTotal(now), totalBefore = taggedTotal(before);
  /** @param {Map<string, number>} prompts @param {number} total @param {string} id */
  const shareOf = (prompts, total, id) => (total > 0 ? (prompts.get(id) || 0) / total : 0);
  const spokes = shownTagIds().map(id => ({ id, share: shareOf(now, totalNow, id), before: shareOf(before, totalBefore, id) }));
  const ids = [...shownTagIds(), ...[...now.keys(), ...before.keys()].filter(id => id !== UNTAGGED && id !== TAG_OTHER && !shownTagIds().includes(id))];
  const rows = [...new Set(ids)].map(id => ({ id, prompts: now.get(id) || 0, share: shareOf(now, totalNow, id), change: (now.get(id) || 0) - (before.get(id) || 0) }))
    .sort((a, b) => b.prompts - a.prompts || ids.indexOf(a.id) - ids.indexOf(b.id));
  if (now.has(TAG_OTHER) || before.has(TAG_OTHER)) {
    rows.push({ id: TAG_OTHER, prompts: now.get(TAG_OTHER) || 0, share: shareOf(now, totalNow, TAG_OTHER), change: (now.get(TAG_OTHER) || 0) - (before.get(TAG_OTHER) || 0) });
  }
  return { spokes, rows, untagged: now.get(UNTAGGED) || 0, tagged: totalNow, period: [first, last], before: [beforeDays[0], beforeDays[beforeDays.length - 1]] };
}
