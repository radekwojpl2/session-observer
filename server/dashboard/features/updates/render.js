'use strict';
// Session Observer dashboard — Updates, in the header after the version: "dev" when the server runs a dev build, and on
// the dev channel a link to a newer version's release notes, with the command that updates in its tooltip.
function renderUpdateNotice() {
  const status = updateView.status;
  elementById('verDev').hidden = !status?.dev;
  const link = elementById('verNew');
  link.hidden = !status?.newer;
  if (!status?.newer) return;
  link.textContent = TEXT.devUpdateShort; // which one: in the tooltip, as the row is narrow
  link.href = `${REPO_URL}/releases/tag/v${encodeURIComponent(status.newer)}`;
  link.title = `${TEXT.devUpdate(status.newer)}. ${TEXT.devUpdateTitle(status.command)}`;
}
