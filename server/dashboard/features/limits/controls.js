'use strict';
// Session Observer dashboard — Limits, the controls: the way to the view from Home's line and from an alert, Read now on
// a card, and Settings → Limits, where it is turned on.
function openLimitsView() {
  setViewVisible('limits', true); // it can be hidden in Settings → Views
  setView('limits');
}

function initLimitsControls() {
  viewBox().addEventListener('click', event => {
    if (closestTo(event, '[data-home-limits]')) openLimitsView();
    const button = closestTo(event, '[data-limits-read]');
    if (button?.dataset.limitsRead) void readLimitsNow(button.dataset.limitsRead);
  });
  const dialog = elementById('limitsSettings');
  elementById('limitsOpen').onclick = async () => {
    elementById('settings').open = false;
    limitsView.settingsError = null;
    dialog.showModal();
    renderLimitsSettings();
    await loadLimits();
    renderLimitsSettings();
  };
  dialog.addEventListener('click', event => {
    if (event.target === dialog || closestTo(event, '[data-close-limits]')) dialog.close(); // the backdrop or ×
  });
  dialog.addEventListener('change', async event => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.dataset.readNow) await changeReadNow({ agent: input.dataset.readNow, on: input.checked });
    else if (input.dataset.readNowKey) await changeReadNow({ agent: input.dataset.readNowKey, keyVariable: input.value.trim() });
    renderLimitsSettings();
  });
}
