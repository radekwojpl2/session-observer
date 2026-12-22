'use strict';
// Session Observer dashboard — Updates, their controls: a dashboard left open asks again now and then, so it sees a new
// dev build. Each new connection asks too (app/data.js): a restarted server can run another version.
function initUpdateControls() {
  setInterval(requestUpdateStatus, UPDATE_CHECK_MS);
  // the dot on the version goes once its release notes are opened: a click, Enter, or a middle click for a new tab
  const label = elementById('ver');
  const notesOpened = () => {
    if (!label.classList.contains('is-new')) return;
    const version = label.textContent;
    // after the browser has followed the link: without the dot, it links to this version's own notes
    setTimeout(() => {
      markVersionSeen(version);
      renderVersion(version);
    });
  };
  label.addEventListener('click', notesOpened);
  label.addEventListener('auxclick', event => { if (event.button === 1) notesOpened(); });
}
