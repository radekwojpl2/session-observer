'use strict';
// Session Observer dashboard — linked tabs, the controls: the Linked switch in the header, and the links to a session
// or a turn (a plain click stays in this tab; a middle click, Ctrl+click or the browser's menu opens a new tab).

// "Linked", or "Linked · 2 tabs" with the tabs linked with this one
function renderLinkedButton() {
  const button = elementById('linked');
  if (!button) return;
  button.hidden = !linkedChannel;
  button.classList.toggle('on', isLinked);
  button.setAttribute('aria-pressed', String(isLinked));
  elementById('linkedTxt').textContent = isLinked && linkedPeers.size ? TEXT.linkedTabs(linkedPeers.size + 1) : TEXT.linked;
}

function setLinked(on) {
  isLinked = on;
  try { sessionStorage.setItem(LINKED_KEY, on ? 'on' : 'off'); } catch { /* storage blocked */ }
  if (on) announceLinkedPresence('hello');
  else {
    announceLinkedPresence('bye');
    linkedPeers.clear();
  }
  renderLinkedButton();
  if (on && state.selectedTurnKey) announceLinkedTurn(state.selectedTurnKey); // the other tabs catch up at once
}

// a link's address, made when it is about to be used: the view and the turn can have changed since it was drawn
function refreshLinkAddress(link) {
  if (link.dataset.addressSession) link.href = sessionAddress(link.dataset.addressSession);
  else if (link.dataset.addressTurn) link.href = turnAddress(link.dataset.addressTurn, link.dataset.addressView, Number(link.dataset.addressSeq) || undefined);
}

const addressLinkOf = target => target.closest?.('a[data-address-session], a[data-address-turn]');

function initLinkedControls() {
  if (typeof BroadcastChannel === 'function') {
    linkedChannel = new BroadcastChannel(LINKED_CHANNEL);
    linkedChannel.onmessage = event => { if (receiveLinkedMessage(event.data)) renderLinkedButton(); };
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
  }, LINKED_BEAT_MS);
  addEventListener('pagehide', () => announceLinkedPresence('bye'));
  // the turn another tab picked lights up once the view has drawn it
  const flashSoon = () => requestAnimationFrame(() => requestAnimationFrame(() => flashLinkedTurn()));
  linkedChannel?.addEventListener('message', event => { if (event.data?.type === 'turn') flashSoon(); });
  for (const name of ['pointerdown', 'focusin', 'contextmenu']) {
    document.addEventListener(name, event => {
      const link = addressLinkOf(event.target);
      if (link) refreshLinkAddress(link);
    }, true);
  }
  // first of all click handlers: a click for a new tab goes to the browser only; a plain click goes on to the
  // dashboard's own handlers, and the browser does not follow the link
  document.addEventListener('click', event => {
    const link = addressLinkOf(event.target);
    if (!link) return;
    if (opensElsewhere(event)) event.stopPropagation();
    else event.preventDefault();
  }, true);
}
