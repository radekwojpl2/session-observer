'use strict';
// Session Observer dashboard — linked tabs, the controls: the Linked switch in the header, and the links to a session
// or a turn (a plain click stays in this tab; a middle click, Ctrl+click or the browser's menu opens a new tab), and
// the outline on Home and Usage of the session the tab beside this one shows.

// "Linked", or "Linked · 2 tabs" when the tab beside this one in the split view is linked too
function renderLinkedButton() {
  const button = elementById('linked');
  if (!button) return;
  button.hidden = !linkedChannel;
  button.classList.toggle('on', isLinked);
  button.setAttribute('aria-pressed', String(isLinked));
  const beside = isLinked ? besideLinkedPeers().length : 0;
  elementById('linkedTxt').textContent = beside ? TEXT.linkedTabs(beside + 1) : TEXT.linked;
}

// On Home and Usage, the session the tab beside this one shows gets an outline: in the sessions list, in Running and in
// Usage's list. A style of its own, so it lasts through every redraw of those lists.
let lastLinkedBeside = '';
function renderLinkedBeside() {
  const ids = [...linkedBesideSessions()];
  const key = ids.join('\n');
  if (key === lastLinkedBeside) return;
  lastLinkedBeside = key;
  let style = elementById('linkedBeside');
  if (!style) {
    style = document.createElement('style');
    style.id = 'linkedBeside';
    document.head.append(style);
  }
  /** @param {string} id */
  const quoted = id => '"' + id.replace(/["\\]/g, '\\$&') + '"';
  // a Running tile is outlined whole, not only its name
  const selectors = ids.map(id => `#panels:is([data-layout="home"], [data-layout="usage"]) :is(#sessions .card[data-id=${quoted(id)}], .mc-tile:has(.mc-name[data-home-session=${quoted(id)}]), [data-home-session=${quoted(id)}]:not(.mc-name), [data-usage-session=${quoted(id)}])`);
  style.textContent = selectors.length ? `${selectors.join(',\n')} { outline: 2px solid var(--accent); outline-offset: -2px; }` : '';
}

/** @param {boolean} on */
function setLinked(on) {
  isLinked = on;
  try { sessionStorage.setItem(LINKED_KEY, on ? 'on' : 'off'); } catch { /* storage blocked */ }
  if (on) announceLinkedPresence('hello');
  else {
    announceLinkedPresence('bye');
    linkedPeers.clear();
  }
  renderLinkedButton();
  renderLinkedBeside();
  if (on && state.selectedTurnKey) announceLinkedTurn(state.selectedTurnKey); // the other tabs catch up at once
}

// a link's address, made when it is about to be used: the view and the turn can have changed since it was drawn
/** @param {HTMLAnchorElement} link */
function refreshLinkAddress(link) {
  if (link.dataset.addressSession) link.href = sessionAddress(link.dataset.addressSession);
  else if (link.dataset.addressTurn) link.href = turnAddress(link.dataset.addressTurn, /** @type {string} */ (link.dataset.addressView), Number(link.dataset.addressSeq) || undefined);
}

/** @param {Element} target */
const addressLinkOf = target => target.closest?.('a[data-address-session], a[data-address-turn]');

function initLinkedControls() {
  if (typeof BroadcastChannel === 'function') {
    linkedChannel = new BroadcastChannel(LINKED_CHANNEL);
    linkedChannel.onmessage = event => {
      receiveLinkedMessage(event.data);
      renderLinkedButton(); // a tab came, went, or moved into or out of this split view
      renderLinkedBeside();
    };
  }
  // this tab's own choice; without one yet, a tab opened from a link in a linked tab starts linked. The address keeps
  // &linked=1 after that, so it must not win over Linked turned off, at a reload
  let saved = null;
  try { saved = sessionStorage.getItem(LINKED_KEY); } catch { /* storage blocked */ }
  if (linkedChannel && (saved ? saved === 'on' : isOpenedLinked())) setLinked(true);
  renderLinkedButton();
  elementById('linked').onclick = () => setLinked(!isLinked);
  setInterval(() => {
    announceLinkedPresence('here');
    if (forgetGoneLinkedPeers()) renderLinkedButton();
    renderLinkedBeside();
  }, LINKED_BEAT_MS);
  addEventListener('pagehide', () => announceLinkedPresence('bye'));
  // put in or taken out of a split view, behind another tab, or the window resized or moved (no event says so): the
  // linked tabs learn it within a second
  const placeChanged = () => {
    announceLinkedPlace();
    renderLinkedButton();
    renderLinkedBeside();
  };
  document.addEventListener('visibilitychange', placeChanged);
  addEventListener('resize', placeChanged);
  setInterval(placeChanged, 1000);
  // the turn another tab picked lights up once the view has drawn it
  const flashSoon = () => requestAnimationFrame(() => requestAnimationFrame(() => flashLinkedTurn()));
  linkedChannel?.addEventListener('message', event => { if (event.data?.type === 'turn') flashSoon(); });
  for (const name of ['pointerdown', 'focusin', 'contextmenu']) {
    document.addEventListener(name, event => {
      const link = addressLinkOf(/** @type {Element} */ (event.target));
      if (link) refreshLinkAddress(/** @type {HTMLAnchorElement} */ (link));
    }, true);
  }
  // first of all click handlers: a click for a new tab goes to the browser only; a plain click goes on to the
  // dashboard's own handlers, and the browser does not follow the link
  document.addEventListener('click', event => {
    const link = addressLinkOf(/** @type {Element} */ (event.target));
    if (!link) return;
    if (opensElsewhere(event)) event.stopPropagation();
    else event.preventDefault();
  }, true);
}
