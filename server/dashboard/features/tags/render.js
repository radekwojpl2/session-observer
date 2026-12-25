'use strict';
// Session Observer dashboard — Tags, how they show: a chip per tag (each built-in tag has a colour of its own), the
// tags of each session in the session list (a click filters the list), the tags of a session on its Overview (add or
// remove one), and Settings → Model → Tags (the built-in tags and what the model reads for each). The session list shows
// no tags: only the tag it is filtered by (a click on a topic in Usage), in its heading.

// the colour slot of a tag: its place in the built-in list (other: grey)
/** @param {string} id */
const tagSlot = id => builtInTagIds().indexOf(id);
/** @param {string} id */
const tagStyle = id => (tagSlot(id) >= 0 ? `style="--tag:var(--tag-${tagSlot(id) + 1})"` : '');

// one tag; `attributes` makes it a button (a filter, a remove)
/**
 * @param {string} id
 * @param {{ button?: string, title?: string, extra?: string }} [options]
 */
function tagChipHtml(id, { button = '', title = '', extra = '' } = {}) {
  const label = escapeHtml(tagLabel(id)), tip = title ? ` title="${escapeHtml(title)}"` : '';
  const cls = `tagchip${id === TAG_OTHER ? ' tag-other' : ''}`;
  return button
    ? `<button type="button" class="${cls}" ${button} ${tagStyle(id)}${tip}>${label}${extra}</button>`
    : `<span class="${cls}" ${tagStyle(id)}${tip}>${label}</span>`;
}

// the session list's heading: the tag it is filtered by, with a button that shows every session again
function tagFilterHtml() {
  if (!tagView.filter || !tagsShown()) return '';
  return `<span class="stagfilter">${tagChipHtml(tagView.filter, { button: 'data-tag-filter-clear', title: TEXT.tags.clearFilter, extra: ' ×' })}</span>`;
}

// who set the tags, and when: "by the model at prompt 1 · qwen2.5" or "set by you"
/** @param {DashboardSession} session */
function tagInfoText(session) {
  const info = session.tagInfo;
  if (!info) return TEXT.tags.waiting;
  if (info.by === 'you') return TEXT.tags.byYou;
  return TEXT.tags.byModel(info.turn) + (info.model ? ` · ${info.model}` : '');
}

// Overview: the session's tags, a × on each, and a list to add one (at most 2), or '' while tags don't show
/** @param {DashboardSession} session */
function sessionOverviewTagsHtml(session) {
  if (!tagsShown() || !session.turns || session.parent) return '';
  const tags = sessionTags(session), text = TEXT.tags;
  const chips = tags.map(id => tagChipHtml(id, { button: `data-tag-remove="${escapeHtml(id)}"`, title: text.remove(tagLabel(id)), extra: ' <span aria-hidden="true">×</span>' })).join('');
  const choices = [...shownTagIds(), TAG_OTHER].filter(id => !tags.includes(id));
  const add = tags.length < 2 ? `<select class="tagadd" data-tag-add aria-label="${escapeHtml(text.add)}"><option value="">${escapeHtml(text.add)}</option>`
    + choices.map(id => `<option value="${escapeHtml(id)}">${escapeHtml(tagLabel(id))}</option>`).join('') + '</select>' : '';
  return `<div class="vtags" data-tag-session="${escapeHtml(session.id)}"><span class="muted">${escapeHtml(text.title)}</span>${chips}${add}<span class="muted vtags-note">${escapeHtml(tagInfoText(session))}</span></div>`;
}

// Settings → Model → Tags: Tag sessions, the built-in tags with what the model reads (clear one to hide it), Tag again
function tagSettingsHtml() {
  const answer = tagView.answer;
  if (!answer) return '';
  const text = TEXT.tags.settings, remote = isRemoteDashboard(), off = !modelConnectionView.answer?.on;
  const disabled = remote || tagView.busy ? ' disabled' : '';
  const rows = answer.tags.map(tag => `<label class="tagset-row"><input type="checkbox" data-tag-shown="${escapeHtml(tag.id)}"${answer.hidden.includes(tag.id) ? '' : ' checked'}${disabled || (!answer.on ? ' disabled' : '')}>`
    + `${tagChipHtml(tag.id)}<span class="tagset-def">${escapeHtml(tag.definition)}</span></label>`).join('');
  const count = sessionsToTagAgain().length;
  const result = tagView.result ? `<p class="stg-result ${tagView.result.ok ? 'ok' : 'bad'}" role="status">${escapeHtml(tagView.result.text)}</p>` : '';
  return `<section class="tagset"><h3>${escapeHtml(text.title)}</h3>
      <label class="tagset-on"><input type="checkbox" id="tagsOn"${answer.on ? ' checked' : ''}${disabled}> ${escapeHtml(text.on)}</label>
      <p class="muted stg-note">${escapeHtml(text.intro)}</p>
      <div class="tagset-list"><div class="tagset-head muted"><span></span><span>${escapeHtml(text.tag)}</span><span>${escapeHtml(text.reads)}</span></div>${rows}</div>
      <p class="muted stg-note">${escapeHtml(text.note)}</p>
      <div class="mdl-foot"><button type="button" data-tag-again${disabled || off || !answer.on || !count ? ' disabled' : ''}>${escapeHtml(text.again(TAG_RECENT_DAYS, count))}</button></div>
      ${result}</section>`;
}
