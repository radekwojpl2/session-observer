'use strict';
// Session Observer dashboard — Overview, the controls: clicks on turns, rows and group cards, chart tooltips and the
// context chart's crosshair.
function initOverviewClicks() {
  elementById('mid').onclick = event => {
    // a link (a PR on the Git card) opens itself, not the turn of its row; a link to a turn opens the turn here
    if (/** @type {Element} */ (event.target).closest('a[href]:not([data-address-turn])')) return;
    // the Overview shows no turn: the one a bar or a row opens shows in Details, brought back if it was hidden
    const turnLink = /** @type {Element} */ (event.target).closest('[data-key]');
    if (turnLink) {
      showHiddenDetails();
      selectTurn(/** @type {string} */ (turnLink.dataset.key));
      viewNeedsDrawing = true;
      renderOverview();
      return;
    }
    const eventLink = /** @type {Element} */ (event.target).closest('[data-seq]');
    if (eventLink) {
      const seq = Number(eventLink.dataset.seq);
      if (turnBySeq.has(seq)) showHiddenDetails();
      if (selectTurnOfSeq(seq)) { viewNeedsDrawing = true; renderOverview(); }
      return;
    }
    const groupCard = /** @type {Element} */ (event.target).closest('[data-st]');
    if (groupCard) {
      state.group = state.group === groupCard.dataset.st ? '' : /** @type {string} */ (groupCard.dataset.st);
      elementById('station').value = state.group;
      refilter();
    }
  };
}

// where the chart tooltip sits, in px: right of and below the pointer, or above it near the bottom of the window
const TOOLTIP_OFFSET = { right: 14, below: 16, above: 10, windowMargin: 8 };

// chart tooltips: one floating box for every [data-tip], here and in the Usage view (features/usage)
/** @type {HTMLElement | null} */
let chartTooltip = null;
/** @param {string} text @param {number} x @param {number} y */
function showChartTooltip(text, x, y) {
  chartTooltip ||= document.body.appendChild(Object.assign(document.createElement('div'), { id: 'vtip' }));
  const tooltip = chartTooltip;
  tooltip.textContent = text;
  tooltip.style.display = 'block';
  const box = tooltip.getBoundingClientRect();
  tooltip.style.left = Math.min(innerWidth - box.width - TOOLTIP_OFFSET.windowMargin, x + TOOLTIP_OFFSET.right) + 'px';
  const belowY = y + TOOLTIP_OFFSET.below;
  tooltip.style.top = (belowY + box.height > innerHeight ? y - box.height - TOOLTIP_OFFSET.above : belowY) + 'px';
}
function hideChartTooltip() {
  if (chartTooltip) chartTooltip.style.display = 'none';
}

// the overview's tooltips, and the context chart's crosshair
function initChartTooltips() {
  const showTooltip = showChartTooltip;
  const hideCrosshairs = () => { for (const crosshair of elementById('mid').querySelectorAll('.xhair')) crosshair.style.display = 'none'; };

  // the context chart: the step nearest the mouse, with its time and context size
  /** @param {HTMLElement} chart @param {MouseEvent} event */
  const showCrosshair = (chart, event) => {
    const geometry = /** @type {NonNullable<typeof contextChartGeometry>} */ (contextChartGeometry), bounds = chart.getBoundingClientRect();
    const mouseX = (event.clientX - bounds.left) * geometry.width / bounds.width;
    const nearest = geometry.points.reduce((best, point) => (Math.abs(point.x - mouseX) < Math.abs(best.x - mouseX) ? point : best));
    const crosshair = /** @type {HTMLElement} */ (chart.querySelector('.xhair'));
    const line = /** @type {HTMLElement} */ (crosshair.querySelector('line')), dot = /** @type {HTMLElement} */ (crosshair.querySelector('circle'));
    crosshair.style.display = '';
    line.setAttribute('x1', String(nearest.x));
    line.setAttribute('x2', String(nearest.x));
    dot.setAttribute('cx', String(nearest.x));
    dot.setAttribute('cy', String(nearest.y));
    const size = TEXT.ofPct(formatCompactNumber(nearest.tokens), formatCompactNumber(geometry.window), Math.round(100 * nearest.tokens / geometry.window));
    showTooltip(`${formatTime(nearest.time)}\n${TEXT.ctxLc} ${size}`, event.clientX, event.clientY);
  };

  elementById('mid').addEventListener('mousemove', event => {
    const chart = /** @type {Element} */ (event.target).closest('svg.vctx');
    if (chart && contextChartGeometry && /** @type {Element} */ (event.target).classList.contains('ov')) return showCrosshair(chart, event);
    hideCrosshairs();
    const withTooltip = /** @type {Element} */ (event.target).closest('[data-tip]');
    if (withTooltip) showTooltip(/** @type {string} */ (withTooltip.dataset.tip), event.clientX, event.clientY);
    else hideChartTooltip();
  });
  elementById('mid').addEventListener('mouseleave', () => { hideChartTooltip(); hideCrosshairs(); });
}

function initOverviewControls() {
  initOverviewClicks();
  initChartTooltips();
}
