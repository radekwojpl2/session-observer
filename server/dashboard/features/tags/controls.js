'use strict';
// Session Observer dashboard — Tags, the controls: the × of the tag the session list is filtered by (a topic clicked
// in Usage) shows every session again, the Overview's × and its list change the session's tags, and Settings → Model
// turns tagging on or off, hides a built-in tag, or tags the recent sessions again.
function initTagControls() {
  void loadTagSettings();
  elementById('sessions').addEventListener('click', event => {
    if (closestTo(event, '[data-tag-filter-clear]')) setTagFilter(tagView.filter);
  });
  elementById('mid').addEventListener('click', event => {
    const remove = closestTo(event, '[data-tag-remove]');
    if (!remove) return;
    const session = state.sessions.get(closestTo(event, '[data-tag-session]')?.dataset.tagSession);
    if (session) void saveSessionTags(session.id, sessionTags(session).filter(id => id !== remove.dataset.tagRemove));
  });
  elementById('mid').addEventListener('change', event => {
    const add = closestOfKind(event, '[data-tag-add]', HTMLSelectElement);
    if (!add || !add.value) return;
    const session = state.sessions.get(closestTo(event, '[data-tag-session]')?.dataset.tagSession);
    if (session) void saveSessionTags(session.id, [...sessionTags(session), add.value]);
  });
  const dialog = elementById('modelSettings');
  dialog.addEventListener('change', event => {
    const box = targetOf(event, HTMLInputElement);
    if (box?.id === 'tagsOn') return void saveTagSettings({ on: box.checked });
    const shown = closestOfKind(event, '[data-tag-shown]', HTMLInputElement);
    if (!shown) return;
    const hidden = new Set(/** @type {TagState} */ (tagView.answer).hidden);
    if (shown.checked) hidden.delete(dataOf(shown, 'tagShown'));
    else hidden.add(dataOf(shown, 'tagShown'));
    void saveTagSettings({ hidden: [...hidden] });
  });
  dialog.addEventListener('click', event => {
    if (closestTo(event, '[data-tag-again]')) void tagRecentSessionsAgain();
  });
}
