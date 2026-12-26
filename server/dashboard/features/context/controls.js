'use strict';
// Session Observer dashboard — Context view, the controls: the toolbar, usage rows, folding turns, and remembering
// which cards are open (the cards themselves open and close as plain <details>).
/** @param {string} target */
function scrollToUsageCard(target) {
  const box = viewBox();
  const card = target === '@msgs' ? box.querySelector('.cxs > .cxturn') : box.querySelector(`.cxs details.cx[data-cx="${target}"]`);
  if (!card) return;
  if (card.tagName === 'DETAILS') /** @type {HTMLDetailsElement} */ (card).open = true;
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const COPIED_NOTICE_MS = 1200; // how long the button says "copied"

/** @param {HTMLElement} button */
function copyContextAsMarkdown(button) {
  navigator.clipboard?.writeText(contextMarkdown()).then(
    () => { button.textContent = TEXT.copied; setTimeout(() => { button.textContent = TEXT.copy; }, COPIED_NOTICE_MS); },
    () => { button.textContent = TEXT.copyFailed; });
}

/** @param {HTMLElement} button */
function handleContextToolbarAction(button) {
  const action = button.dataset.cxx;
  if (action === 'copy') return copyContextAsMarkdown(button);
  if (action === 'topen' || action === 'tclose') {
    for (const section of viewBox().querySelectorAll('.cxs > .cxturn')) setContextTurnCollapsed(section, action === 'tclose');
    contextView.renderKey = '';
    return;
  }
  const open = action === 'open';
  for (const card of viewBox().querySelectorAll('details.cx')) /** @type {HTMLDetailsElement} */ (card).open = open;
}

// Registered before the views' own click handlers (app/view-controls.js), so the turn arrow's handler runs first.
function initContextControls() {
  // The arrow only folds the turn: stop the click before it reaches the header's "show in Details". (Registered before
  // the view's other click handlers, so it runs first.)
  viewBox().addEventListener('click', event => {
    const toggle = closestTo(event, '[data-cxtt]');
    if (!toggle) return;
    event.stopImmediatePropagation();
    const section = /** @type {HTMLElement} */ (toggle.closest('.cxturn'));
    setContextTurnCollapsed(section, !section.classList.contains('shut'));
    contextView.renderKey = ''; // the cached HTML no longer matches
  });
  viewBox().addEventListener('click', () => { if (state.view === 'context') lastContextClickAt = Date.now(); }, true);
  viewBox().addEventListener('click', event => {
    const rangeButton = closestOfKind(event, '[data-cxm]', HTMLButtonElement);
    if (rangeButton && !rangeButton.disabled) {
      contextRange = dataOf(rangeButton, 'cxm');
      storage.set(SETTING_KEYS.contextRange, contextRange);
      viewNeedsDrawing = true;
      return;
    }
    const orderButton = closestTo(event, '[data-cxo]');
    if (orderButton) {
      contextOrder = dataOf(orderButton, 'cxo');
      storage.set(SETTING_KEYS.contextOrder, contextOrder);
      viewNeedsDrawing = true;
      renderDetails();
      return;
    }
    const bookkeepingBox = closestOfKind(event, '[data-cxa]', HTMLInputElement);
    if (bookkeepingBox) {
      showBookkeeping = bookkeepingBox.checked;
      storage.set(SETTING_KEYS.contextBookkeeping, showBookkeeping ? '1' : '0');
      viewNeedsDrawing = true;
      return;
    }
    const usageRow = closestTo(event, '[data-cxgo]');
    if (usageRow) {
      contextUsagePick = dataOf(usageRow, 'cxcat');
      for (const row of viewBox().querySelectorAll('.cu-row.on')) row.classList.remove('on');
      usageRow.classList.add('on');
      return scrollToUsageCard(dataOf(usageRow, 'cxgo'));
    }
    const actionButton = closestTo(event, '[data-cxx]');
    if (actionButton) handleContextToolbarAction(actionButton);
  });

  // remember which cards are open ('toggle' does not bubble); "-id" marks a card that starts open but was closed
  viewBox().addEventListener('toggle', event => {
    const card = targetOf(event, HTMLDetailsElement), id = card?.dataset.cx;
    if (!card || id === undefined) return;
    if (card.open) {
      openContextCards.add(id);
      openContextCards.delete('-' + id);
    } else {
      openContextCards.delete(id);
      openContextCards.add('-' + id);
    }
  }, true);
}
