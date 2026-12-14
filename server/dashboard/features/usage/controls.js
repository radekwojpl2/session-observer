'use strict';
// Session Observer dashboard — Usage, the controls: the period, the grouping and the measure (each kept in the
// browser), a session that opens its Overview, loading older days, and the tooltips of its chart and lists.
function setUsageChoice(field, value, settingKey) {
  usageView[field] = value;
  storage.set(settingKey, String(value));
  markViewDirty();
}

function initUsageControls() {
  viewBox().addEventListener('click', event => {
    if (state.view !== 'usage') return;
    const period = event.target.closest('[data-usage-period]');
    if (period) {
      setUsageChoice('period', Number(period.dataset.usagePeriod), SETTING_KEYS.usagePeriod);
      return showUsage();
    }
    const grouping = event.target.closest('[data-usage-grouping]');
    if (grouping) return setUsageChoice('grouping', grouping.dataset.usageGrouping, SETTING_KEYS.usageGrouping);
    const measure = event.target.closest('[data-usage-measure]');
    if (measure) return setUsageChoice('measure', measure.dataset.usageMeasure, SETTING_KEYS.usageMeasure);
    const older = event.target.closest('[data-usage-load-older]');
    if (older) return void loadOlderSessions(older);
    const row = event.target.closest('[data-usage-session]');
    if (!row) return;
    openSessionView('overview', row.dataset.usageSession);
    void selectScope(row.dataset.usageSession);
  });
  viewBox().addEventListener('mousemove', event => {
    const withTooltip = state.view === 'usage' && event.target.closest('[data-tip]');
    if (withTooltip) showChartTooltip(withTooltip.dataset.tip, event.clientX, event.clientY);
    else if (state.view === 'usage') hideChartTooltip();
  });
  viewBox().addEventListener('mouseleave', hideChartTooltip);
}
