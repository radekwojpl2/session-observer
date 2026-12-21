'use strict';
// Session Observer dashboard — linked tabs, the model: the address of a session or a turn (so a link opens it in a new
// tab or the browser's split view), and the turn picked here, sent to the other tabs of this dashboard.
const LINKED_CHANNEL = 'session-observer-linked'; // a BroadcastChannel is per origin: each dashboard port has its own
const LINKED_KEY = 'so.linked'; // in sessionStorage: each tab keeps its own choice until it closes
const linkedTabId = Math.random().toString(36).slice(2);
let linkedChannel = null; // null where the browser has no BroadcastChannel
let isLinked = false;
let applyingLinkedTurn = false; // a turn another tab picked: it is not sent back
// the other linked tabs: tab id → when it last said so. Each linked tab says "here" every LINKED_BEAT_MS; one that has
// not for LINKED_GONE_MS is closed or no longer linked.
const LINKED_BEAT_MS = 10000, LINKED_GONE_MS = 25000;
const linkedPeers = new Map();
const LINKED_FLASH_MS = 1400; // how long a turn another tab picked lights up

// a click the browser handles itself: a new tab, a new window, the split view
const opensElsewhere = event => event.button !== 0 || !!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);

const sessionIdOfTurnKey = key => key.slice(0, key.lastIndexOf(':'));

// the view a link to a session opens: the one this tab shows, or else the session view used last
const linkView = () => (SESSION_VIEWS.includes(state.view) ? state.view : lastSessionView);

// ?layout=<view>#session=<id>, then &turn=<n> or &tool=<tool call id> (app/data.js reads them); &linked=1 when this tab
// is linked, so the tab the link opens starts linked too
function sessionAddress(sessionId, { view = linkView(), turn = null, tool = null } = {}) {
  const target = tool ? '&tool=' + encodeURIComponent(tool) : turn !== null ? '&turn=' + turn : '';
  return `${location.pathname}?layout=${encodeURIComponent(view)}#session=${encodeURIComponent(sessionId)}${target}${isLinked ? '&linked=1' : ''}`;
}

const isOpenedLinked = () => /[#&]linked=1(&|$)/.test(location.hash);

// a turn's number in the address, as targetEvent (app/data.js) counts it: prompts from 1, 0 before the first. When the
// dashboard holds only the session's newest events, the prompts it lacks are the first ones. Null: no number fits.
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
function turnAddress(key, view, seq) {
  const sessionId = sessionIdOfTurnKey(key);
  const call = seq ? state.events.find(event => event.seq === seq) : null;
  if (call?.data?.tool_use_id) return sessionAddress(sessionId, { view, tool: call.data.tool_use_id });
  const turn = findTurn(key);
  return sessionAddress(sessionId, { view, turn: turn ? addressTurnNumber(turn) : null });
}

// the attributes of a link to a turn: its address is filled in when the link is about to be used (controls.js),
// because counting the prompts for every turn on every draw costs too much
const turnLinkAttributes = (key, view, seq) =>
  `href="${escapeHtml(sessionAddress(sessionIdOfTurnKey(key), { view }))}" data-address-turn="${escapeHtml(key)}" data-address-view="${escapeHtml(view)}"${seq ? ` data-address-seq="${seq}"` : ''}`;

const sessionLinkAttributes = sessionId =>
  `href="${escapeHtml(sessionAddress(sessionId))}" data-address-session="${escapeHtml(sessionId)}"`;

// a turn picked in this tab goes to the linked tabs; a tab that shows another session does nothing with it
function announceLinkedTurn(key, seq) {
  if (!isLinked || applyingLinkedTurn || !linkedChannel || !key) return;
  linkedChannel.postMessage({ type: 'turn', from: linkedTabId, session: sessionIdOfTurnKey(key), key, seq: seq ?? null });
}

// "hello" asks the linked tabs to answer; "here" answers, and repeats every LINKED_BEAT_MS; "bye" when a tab unlinks
// or closes. A tab that is not linked says nothing, and counts no one.
function announceLinkedPresence(type) {
  if (linkedChannel && (isLinked || type === 'bye')) linkedChannel.postMessage({ type, from: linkedTabId });
}

// true when the number of the other linked tabs changed
function receiveLinkedPresence(message, now = Date.now()) {
  const before = linkedPeers.size;
  if (message.type === 'bye' || !isLinked) linkedPeers.delete(message.from);
  else {
    linkedPeers.set(message.from, now);
    if (message.type === 'hello') announceLinkedPresence('here');
  }
  return linkedPeers.size !== before;
}

// the tabs that stopped saying "here"; true when the number changed
function forgetGoneLinkedPeers(now = Date.now()) {
  const before = linkedPeers.size;
  for (const [id, seen] of linkedPeers) if (now - seen > LINKED_GONE_MS) linkedPeers.delete(id);
  return linkedPeers.size !== before;
}

function receiveLinkedMessage(message) {
  if (!message || message.from === linkedTabId) return false;
  if (message.type === 'turn') return void receiveLinkedTurn(message);
  return receiveLinkedPresence(message);
}

function receiveLinkedTurn(message) {
  if (!isLinked || !message || message.from === linkedTabId) return;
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
let linkedFlash = null;
function flashLinkedTurn(now = Date.now()) {
  if (!linkedFlash || now - linkedFlash.at > LINKED_FLASH_MS) return void (linkedFlash = null);
  const key = CSS.escape(linkedFlash.key);
  const target = document.querySelector(`#center .cturn[data-tk="${key}"] .cthp, #center .cxturn[data-tk="${key}"], #center [data-key="${key}"]`);
  if (!target) return;
  linkedFlash = null;
  target.animate?.([{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: '0 0 0 3px transparent' }], { duration: LINKED_FLASH_MS, easing: 'ease-out' });
}
