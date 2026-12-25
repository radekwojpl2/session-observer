'use strict';
// Session Observer dashboard — Usage, the controls: the period, the grouping and the measure (each kept in the
// browser), a session that opens its Overview, loading older days, and the tooltips of its chart and lists.
/** @param {'period' | 'grouping' | 'measure'} field @param {string | number} value @param {string} settingKey */
function setUsageChoice(field, value, settingKey) {
  Object.assign(usageView, { [field]: value });
  storage.set(settingKey, String(value));
  markViewDirty();
}

// the hover card of a day in the chart: over its column, near the top of the chart, inside the tile
/** @param {HTMLElement | null} column */
function showUsageDayCard(column) {
  const chart = column?.closest('.uchart'), card = (chart || viewBox()).querySelector('.uhover');
  for (const hovered of viewBox().querySelectorAll('.ucol.on')) if (hovered !== column) hovered.classList.remove('on');
  if (!card) return;
  const entry = column && usageShown?.perDay[Number(column.dataset.usageDay)];
  if (!entry) { card.hidden = true; return; }
  column.classList.add('on');
  if (card.dataset.day !== entry.day) { card.innerHTML = usageDayCardHtml(/** @type {UsageSummary} */ (usageShown), entry); card.dataset.day = entry.day; }
  card.hidden = false;
  const bounds = /** @type {HTMLElement} */ (chart).getBoundingClientRect(), columnBounds = column.getBoundingClientRect(), half = card.offsetWidth / 2;
  const centre = columnBounds.left + columnBounds.width / 2 - bounds.left;
  card.style.left = Math.max(half, Math.min(bounds.width - half, centre)) + 'px';
}

function initUsageControls() {
  viewBox().addEventListener('click', event => {
    if (state.view !== 'usage') return;
    const period = /** @type {Element} */ (event.target).closest('[data-usage-period]');
    if (period) {
      setUsageChoice('period', Number(period.dataset.usagePeriod), SETTING_KEYS.usagePeriod);
      return showUsage();
    }
    const grouping = /** @type {Element} */ (event.target).closest('[data-usage-grouping]');
    if (grouping) return setUsageChoice('grouping', /** @type {string} */ (grouping.dataset.usageGrouping), SETTING_KEYS.usageGrouping);
    const measure = /** @type {Element} */ (event.target).closest('[data-usage-measure]');
    if (measure) return setUsageChoice('measure', /** @type {string} */ (measure.dataset.usageMeasure), SETTING_KEYS.usageMeasure);
    const topic = /** @type {Element} */ (event.target).closest('[data-usage-topic]'); // By topic: the session list shows that tag's sessions
    if (topic) { setTagFilter(/** @type {string} */ (topic.dataset.usageTopic)); return markViewDirty(); }
    const older = /** @type {Element} */ (event.target).closest('[data-usage-load-older]');
    if (older) return void loadOlderSessions(/** @type {HTMLButtonElement} */ (older));
    const row = /** @type {Element} */ (event.target).closest('[data-usage-session]');
    if (!row) return;
    if (sendLinkedSession(/** @type {string} */ (row.dataset.usageSession))) return; // a linked tab beside this one opens it (features/linked)
    openSessionView('overview', row.dataset.usageSession);
    void selectScope(/** @type {string} */ (row.dataset.usageSession));
  });
  viewBox().addEventListener('mousemove', event => {
    if (state.view !== 'usage') return;
    const day = /** @type {Element} */ (event.target).closest('[data-usage-day]');
    showUsageDayCard(day);
    const withTooltip = !day && /** @type {Element} */ (event.target).closest('[data-tip]');
    if (withTooltip) showChartTooltip(/** @type {string} */ (withTooltip.dataset.tip), event.clientX, event.clientY);
    else hideChartTooltip();
  });
  viewBox().addEventListener('mouseleave', () => { hideChartTooltip(); showUsageDayCard(null); });
}
