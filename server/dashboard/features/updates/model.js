'use strict';
// Session Observer dashboard — Updates, their data: the server's channel, whether it runs a dev build, and on the dev
// channel a newer version to update to (GET /api/update). The server asks GitHub at most once an hour; this only reads
// its answer.
const UPDATE_CHECK_MS = 30 * 60 * 1000;

const updateView = { status: null }; // { version, channel, dev, newer, command }

async function requestUpdateStatus() {
  try {
    const response = await fetch('/api/update');
    if (!response.ok) return; // a server from before the dev channel has no /api/update
    updateView.status = await response.json();
  } catch {
    return;
  }
  renderUpdateNotice();
}
