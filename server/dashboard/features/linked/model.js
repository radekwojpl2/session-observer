'use strict';
// Session Observer dashboard — linked tabs, the model: the address of a session or a turn (so a link opens it in a new
// tab or the browser's split view), and the turn picked here, sent to the linked tab beside this one in the split view.
// A session picked in one tab opens in the tab beside too, when that one shows a session view; a Home or Usage tab
// stays as it is.
/** @type {('x' | 'y' | 'width' | 'height')[]} */
const WINDOW_SIDES = ['x', 'y', 'width', 'height'];
const LINKED_CHANNEL = 'session-observer-linked'; // a BroadcastChannel is per origin: each dashboard port has its own
const LINKED_KEY = 'so.linked'; // in sessionStorage: each tab keeps its own choice until it closes
const linkedTabId = Math.random().toString(36).slice(2);
/** @type {BroadcastChannel | null} */
let linkedChannel = null; // null where the browser has no BroadcastChannel
let isLinked = false;
let applyingLinkedTurn = false; // a turn another tab picked: it is not sent back
// the other linked tabs: tab id → { seen: when it last said so, follows: it shows a session view, session: the session
// it shows then }. Each linked tab says "here" every LINKED_BEAT_MS, and when its view or session changes; one that
// has not for LINKED_GONE_MS is closed or no longer linked.
const LINKED_BEAT_MS = 10000, LINKED_GONE_MS = 25000;
/** @type {Map<string, LinkedPeer>} */
const linkedPeers = new Map();
// the views that stay as they are when they send a picked session to the tab beside; the session views send and
// follow (Compare does neither)
const LINKED_SENDING_VIEWS = ['home', 'usage'];
let lastLinkedPlace = ''; // what this tab last said it shows
const LINKED_FLASH_MS = 1400; // how long a turn another tab picked lights up

// a click the browser handles itself: a new tab, a new window, the split view
/** @param {MouseEvent} event */
const opensElsewhere = event => event.button !== 0 || !!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);

/** @param {string} key */
const sessionIdOfTurnKey = key => key.slice(0, key.lastIndexOf(':'));

// the view a link to a session opens: the one this tab shows, or else the session view used last
const linkView = () => (SESSION_VIEWS.includes(state.view) ? state.view : lastSessionView);

// ?layout=<view>#session=<id>, then &turn=<n> or &tool=<tool call id> (app/data.js reads them); &linked=1 when this tab
// is linked, so the tab the link opens starts linked too
/**
 * @param {string} sessionId
 * @param {{ view?: string, turn?: number | null, tool?: string | null }} [options]
 */
function sessionAddress(sessionId, { view = linkView(), turn = null, tool = null } = {}) {
  const target = tool ? '&tool=' + encodeURIComponent(tool) : turn !== null ? '&turn=' + turn : '';
  return `${location.pathname}?layout=${encodeURIComponent(view)}#session=${encodeURIComponent(sessionId)}${target}${isLinked ? '&linked=1' : ''}`;
}

const isOpenedLinked = () => /[#&]linked=1(?:&|$)/.test(location.hash);

// a turn's number in the address, as targetEvent (app/data.js) counts it: prompts from 1, 0 before the first. When the
// dashboard holds only the session's newest events, the prompts it lacks are the first ones. Null: no number fits.
/** @param {DashboardTurn} turn */
function addressTurnNumber(turn) {
  const sessionId = sessionIdOfTurnKey(turn.key);
  const prompts = state.events.filter(event => event.session_id === sessionId && event.event === 'UserPromptSubmit');
  const lacking = Math.max(0, (state.sessions.get(sessionId)?.turns ?? 0) - prompts.length);
  const prompt = turn.events.find(event => event.event === 'UserPromptSubmit');
  if (!prompt) return lacking ? null : 0;
  const index = prompts.indexOf(prompt);
  return index < 0 ? null : lacking + index + 1;
}

// the address of a turn, or of the tool call with this seq in it
/**
 * @param {string} key
 * @param {string} view
 * @param {number | undefined} seq
 */
function turnAddress(key, view, seq) {
  const sessionId = sessionIdOfTurnKey(key);
  const call = seq ? state.events.find(event => event.seq === seq) : null;
  if (call?.data?.tool_use_id) return sessionAddress(sessionId, { view, tool: call.data.tool_use_id });
  const turn = findTurn(key);
  return sessionAddress(sessionId, { view, turn: turn ? addressTurnNumber(turn) : null });
}

// the attributes of a link to a turn: its address is filled in when the link is about to be used (controls.js),
// because counting the prompts for every turn on every draw costs too much
/**
 * @param {string} key
 * @param {string} view
 * @param {number | undefined} [seq]
 */
const turnLinkAttributes = (key, view, seq) =>
  `href="${escapeHtml(sessionAddress(sessionIdOfTurnKey(key), { view }))}" data-address-turn="${escapeHtml(key)}" data-address-view="${escapeHtml(view)}"${seq ? ` data-address-seq="${seq}"` : ''}`;

/** @param {string} sessionId */
const sessionLinkAttributes = sessionId =>
  `href="${escapeHtml(sessionAddress(sessionId))}" data-address-session="${escapeHtml(sessionId)}"`;

// Linked works only between the two tabs of one split view. No browser tells a page that it is in a split view, but
// only there do two tabs show at the same time in the same window: both are visible, and both give the same window
// position and size. A tab in another window, or behind another tab, is not linked with this one.
const linkedWindow = () => ({ x: screenX, y: screenY, width: outerWidth, height: outerHeight, shown: document.visibilityState === 'visible' });

/** @param {LinkedWindow | null | undefined} frame */
function isInThisSplitView(frame) {
  const own = linkedWindow();
  return !!frame && own.shown && frame.shown === true && WINDOW_SIDES.every(side => frame[side] === own[side]);
}

// the other linked tabs in this tab's split view (one, or none)
const besideLinkedPeers = () => [...linkedPeers.values()].filter(peer => isInThisSplitView(peer.window));

// a turn picked in this tab goes to the linked tab beside it; one that shows another session does nothing with it
/**
 * @param {string} key
 * @param {number | undefined} [seq]
 */
function announceLinkedTurn(key, seq) {
  if (!isLinked || applyingLinkedTurn || !linkedChannel || !key) return;
  linkedChannel.postMessage({ type: 'turn', from: linkedTabId, window: linkedWindow(), session: sessionIdOfTurnKey(key), key, seq: seq ?? null });
}

const followsLinkedSessions = () => SESSION_VIEWS.includes(state.view);

// what this tab says about itself in "hello" and "here": its window, whether it follows, and the session it shows then
const linkedPlace = () => ({ window: linkedWindow(), ...(followsLinkedSessions() ? { follows: true, session: state.scope } : { follows: false, session: null }) });

// "hello" asks the linked tabs to answer; "here" answers, and repeats every LINKED_BEAT_MS; "bye" when a tab unlinks
// or closes. Only a linked tab says these, and counts the others.
/** @param {LinkedPresence['type']} type */
function announceLinkedPresence(type) {
  if (!linkedChannel || !(isLinked || type === 'bye')) return;
  if (type === 'bye') return void linkedChannel.postMessage({ type, from: linkedTabId });
  const place = linkedPlace();
  lastLinkedPlace = JSON.stringify(place);
  linkedChannel.postMessage({ type, from: linkedTabId, ...place });
}

// the view, the session or the window of this tab changed, or it was shown or hidden: the linked tabs learn it at
// once, not at the next "here"
function announceLinkedPlace() {
  if (isLinked && JSON.stringify(linkedPlace()) !== lastLinkedPlace) announceLinkedPresence('here');
}

// true when the number of the other linked tabs changed
/**
 * @param {LinkedPresence} message
 * @param {number} [now]
 */
function receiveLinkedPresence(message, now = Date.now()) {
  const before = linkedPeers.size;
  if (message.type === 'bye' || !isLinked) linkedPeers.delete(message.from);
  else {
    linkedPeers.set(message.from, { seen: now, window: message.window ?? null, follows: message.follows === true, session: message.session ?? null });
    if (message.type === 'hello') announceLinkedPresence('here');
  }
  return linkedPeers.size !== before;
}

// the tabs that stopped saying "here"; true when the number changed
function forgetGoneLinkedPeers(now = Date.now()) {
  const before = linkedPeers.size;
  for (const [id, peer] of linkedPeers) if (now - peer.seen > LINKED_GONE_MS) linkedPeers.delete(id);
  return linkedPeers.size !== before;
}

/** @param {LinkedMessage | null} message */
function receiveLinkedMessage(message) {
  if (!message || message.from === linkedTabId) return false;
  if (message.type === 'turn') return void receiveLinkedTurn(message);
  if (message.type === 'session') return void receiveLinkedSession(message);
  return receiveLinkedPresence(message);
}

// the session the linked tab beside this one shows, when it follows: a Home or Usage tab marks it
function linkedBesideSessions() {
  /** @type {Set<string>} */
  const sessions = new Set();
  if (isLinked) for (const peer of besideLinkedPeers()) if (peer.follows && peer.session && peer.session !== ALL_SESSIONS) sessions.add(peer.session);
  return sessions;
}

// A session picked in this tab goes to the linked tab beside it, when that one shows a session view. True when this
// tab must stay as it is: it shows Home or Usage, and the tab beside opens the session in its place. False: the
// session opens in this tab, as without Linked (a session view tab opens it too, beside the other).
/** @param {string} sessionId */
function sendLinkedSession(sessionId) {
  if (!isLinked || !linkedChannel || !sessionId || sessionId === ALL_SESSIONS) return false;
  const stays = LINKED_SENDING_VIEWS.includes(state.view);
  if (!stays && !followsLinkedSessions()) return false; // Compare picks for its own slots
  if (!besideLinkedPeers().some(peer => peer.follows)) return false;
  linkedChannel.postMessage({ type: 'session', from: linkedTabId, window: linkedWindow(), session: sessionId }); // its "here" marks it
  return stays;
}

// a session the tab beside picked: a tab that shows a session view opens it, in the view it shows
/** @param {LinkedSession} message */
function receiveLinkedSession(message) {
  if (!isLinked || !isInThisSplitView(message.window) || !followsLinkedSessions()) return;
  if (message.session === state.scope || !state.sessions.has(message.session)) return;
  void selectScope(message.session);
  announceLinkedPlace();
}

/** @param {LinkedTurn} message */
function receiveLinkedTurn(message) {
  if (!isLinked || !message || message.from === linkedTabId || !isInThisSplitView(message.window)) return;
  if (message.session !== state.scope || !findTurn(message.key)) return;
  if (state.selectedTurnKey === message.key && (message.seq === null || state.openEventSeqs.has(message.seq))) return;
  applyingLinkedTurn = true;
  try {
    selectTurn(message.key, message.seq ?? undefined);
  } finally {
    applyingLinkedTurn = false;
  }
  viewNeedsDrawing = true; // Chat and Context scroll to the picked turn when they draw (app/views.js)
  linkedFlash = { key: message.key, at: Date.now() };
}

// the turn another tab picked, lit up for a moment once the view has drawn it, so you see why the view moved
/** @type {{ key: string, at: number } | null} */
let linkedFlash = null;
function flashLinkedTurn(now = Date.now()) {
  if (!linkedFlash || now - linkedFlash.at > LINKED_FLASH_MS) return void (linkedFlash = null);
  const key = CSS.escape(linkedFlash.key);
  const target = document.querySelector(`#center .cturn[data-tk="${key}"] .cthp, #center .cxturn[data-tk="${key}"], #center [data-key="${key}"]`);
  if (!target) return;
  linkedFlash = null;
  target.animate?.([{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: '0 0 0 3px transparent' }], { duration: LINKED_FLASH_MS, easing: 'ease-out' });
}
