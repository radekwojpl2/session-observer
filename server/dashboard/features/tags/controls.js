'use strict';
// Session Observer dashboard — Tags, the controls: the × of the tag the session list is filtered by (a topic clicked
// in Usage) shows every session again, the Overview's × and its list change the session's tags, and Settings → Model
// turns tagging on or off, hides a built-in tag, or tags the recent sessions again.
function initTagControls() {
  void loadTagSettings();
  elementById('sessions').addEventListener('click', event => {
    if (/** @type {Element} */ (event.target).closest('[data-tag-filter-clear]')) setTagFilter(tagView.filter);
  });
  elementById('mid').addEventListener('click', event => {
    const remove = /** @type {Element} */ (event.target).closest('[data-tag-remove]');
    if (!remove) return;
    const sessionId = /** @type {string} */ (/** @type {HTMLElement} */ (remove.closest('[data-tag-session]')).dataset.tagSession), session = state.sessions.get(sessionId);
    if (session) void saveSessionTags(sessionId, sessionTags(session).filter(id => id !== remove.dataset.tagRemove));
  });
  elementById('mid').addEventListener('change', event => {
    const add = /** @type {HTMLSelectElement | null} */ (/** @type {Element} */ (event.target).closest('[data-tag-add]'));
    if (!add || !add.value) return;
    const sessionId = /** @type {string} */ (/** @type {HTMLElement} */ (add.closest('[data-tag-session]')).dataset.tagSession), session = state.sessions.get(sessionId);
    if (session) void saveSessionTags(sessionId, [...sessionTags(session), add.value]);
  });
  const dialog = elementById('modelSettings');
  dialog.addEventListener('change', event => {
    if (/** @type {Element} */ (event.target).id === 'tagsOn') return void saveTagSettings({ on: /** @type {HTMLInputElement} */ (event.target).checked });
    const shown = /** @type {HTMLInputElement | null} */ (/** @type {Element} */ (event.target).closest('[data-tag-shown]'));
    if (!shown) return;
    const hidden = new Set(/** @type {TagState} */ (tagView.answer).hidden);
    if (shown.checked) hidden.delete(/** @type {string} */ (shown.dataset.tagShown));
    else hidden.add(/** @type {string} */ (shown.dataset.tagShown));
    void saveTagSettings({ hidden: [...hidden] });
  });
  dialog.addEventListener('click', event => {
    if (/** @type {Element} */ (event.target).closest('[data-tag-again]')) void tagRecentSessionsAgain();
  });
}
