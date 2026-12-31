'use strict';
// Session Observer dashboard — Limits, the controls: the way to the view from Home's line and from an alert.
function openLimitsView() {
  setViewVisible('limits', true); // it can be hidden in Settings → Views
  setView('limits');
}

function initLimitsControls() {
  viewBox().addEventListener('click', event => {
    if (closestTo(event, '[data-home-limits]')) openLimitsView();
  });
}
