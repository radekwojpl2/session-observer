'use strict';
// Session Observer dashboard — Updates, their controls: a dashboard left open asks again now and then, so it sees a new
// dev build. Each new connection asks too (app/data.js): a restarted server can run another version.
function initUpdateControls() {
  setInterval(requestUpdateStatus, UPDATE_CHECK_MS);
}
