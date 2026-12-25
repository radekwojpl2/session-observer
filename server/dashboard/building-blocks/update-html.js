'use strict';
// Session Observer dashboard — changing a drawn part of the page into its new HTML without drawing it again: an element
// that is still there stays the same element, so it keeps its hover, its keyboard focus, its running transition and
// what a script put in it. Only what differs is changed. Home and Left behind use it (app/views.js): their times move all the time.
//   data-item  names an element among its siblings (a session's tile), so it is found again wherever it moved to
//              (not data-key: that is a turn, and a click on one selects it, app/view-controls.js)
//   data-live  an element a script fills in (a window's picture): the new HTML never changes it

// the children of `box` become those of `html`
/** @type {(box: Element, html: string) => void} */
function updateHtml(box, html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  updateChildren(box, template.content);
}

/** @type {(node: Node) => string | null} */
const updateKeyOf = node => (node.nodeType === 1 ? /** @type {Element} */ (node).getAttribute('data-item') : null);
/** @type {(node: Node) => boolean} */
const isLiveNode = node => node.nodeType === 1 && /** @type {Element} */ (node).hasAttribute('data-live');
// nodes of one kind: elements with the same tag (both filled in by a script, or neither), or two texts
/** @type {(a: Node, b: Node) => boolean} */
const isSameKind = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && isLiveNode(a) === isLiveNode(b);

/** @type {(from: Node, to: Node) => void} */
function updateChildren(from, to) {
  const nextKeys = new Set([...to.childNodes].map(updateKeyOf));
  const keyed = new Map();
  // the keyed ones that are gone go first, so those that stay don't have to move
  for (const child of [...from.childNodes]) {
    const key = updateKeyOf(child);
    if (key === null) continue;
    if (nextKeys.has(key)) keyed.set(key, child);
    else from.removeChild(child);
  }
  let place = from.firstChild; // where the next child goes: before this one
  // an element with no key is the next one of its kind, up to a keyed one; what stood before it is gone
  /** @type {(next: Node) => Node | null} */
  const nextUnkeyed = next => {
    let found = place;
    while (found && updateKeyOf(found) === null && !isSameKind(found, next)) found = found.nextSibling;
    if (!found || updateKeyOf(found) !== null) return null;
    while (place !== found) { const gone = /** @type {ChildNode} */ (place); place = gone.nextSibling; from.removeChild(gone); }
    return found;
  };
  for (const next of [...to.childNodes]) {
    const key = updateKeyOf(next);
    let child = key === null ? nextUnkeyed(next) : keyed.get(key);
    if (child && !isSameKind(child, next)) child = null;
    if (!child) { from.insertBefore(next, place); continue; }
    keyed.delete(key);
    if (child === place) place = child.nextSibling;
    else from.insertBefore(child, place);
    updateNode(child, next);
  }
  while (place) {
    const gone = place;
    place = place.nextSibling;
    from.removeChild(gone);
  }
}

/** @type {(node: Node, next: Node) => void} */
function updateNode(node, next) {
  if (node.nodeType !== 1) {
    if (node.nodeValue !== next.nodeValue) node.nodeValue = next.nodeValue;
    return;
  }
  if (isLiveNode(next)) return;
  const element = /** @type {Element} */ (node), nextElement = /** @type {Element} */ (next);
  for (const { name } of [...element.attributes]) if (!nextElement.hasAttribute(name)) element.removeAttribute(name);
  for (const { name, value } of [...nextElement.attributes]) if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  updateChildren(node, next);
}
