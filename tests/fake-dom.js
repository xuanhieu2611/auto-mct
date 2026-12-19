// A small stand-in for the browser DOM, enough for panel code that finds elements by ID, sets their text and
// properties, and builds lists. getElementById makes an element on first use. Not a test file itself.
class FakeNode {
  constructor(document) {
    this.ownerDocument = document;
    this.parentNode = null;
    this.childNodes = [];
  }
  get textContent() {
    return this.childNodes.map(child => child.textContent).join('');
  }
  set textContent(text) {
    this.replaceChildren(...(text === '' ? [] : [this.ownerDocument.createTextNode(String(text))]));
  }
  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.childNodes;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
  replaceWith(node) {
    const parent = this.parentNode;
    if (!parent) return;
    const at = parent.childNodes.indexOf(this);
    node.remove();
    this.remove();
    parent.childNodes.splice(at, 0, node);
    node.parentNode = parent;
  }
}

class FakeText extends FakeNode {
  constructor(document, data) {
    super(document);
    this.data = data;
  }
  get textContent() {
    return this.data;
  }
  set textContent(text) {
    this.data = String(text);
  }
}

class FakeElement extends FakeNode {
  constructor(document, tagName, id = '') {
    super(document);
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.open = false;
    this.value = '';
    this.validity = { valid: true };
  }
  get children() {
    return this.childNodes.filter(child => child instanceof FakeElement);
  }
  get selectedOptions() {
    return [{ textContent: this.value, dataset: {} }];
  }
  append(...nodes) {
    for (const node of nodes) this.insertBefore(typeof node === 'string' ? this.ownerDocument.createTextNode(node) : node, null);
  }
  insertBefore(node, before) {
    node.remove();
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) child.remove();
    this.append(...nodes);
  }
  contains(node) {
    for (let at = node; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  toggleAttribute(name, on) {
    if (on) this.attributes.set(name, '');
    else this.attributes.delete(name);
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatchEvent(event) {
    for (const listener of this.listeners.get(event.type) ?? []) listener(event);
    return true;
  }
  // A click as a person makes it, so handlers that ignore double clicks still run.
  click() {
    this.dispatchEvent({ type: 'click', detail: 1 });
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  closest() {
    return null;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  select() {}
  checkValidity() {
    return this.validity.valid;
  }
  reportValidity() {
    return this.validity.valid;
  }
}

function createDocument() {
  const elements = new Map();
  const document = {
    activeElement: null,
    createElement: tagName => new FakeElement(document, tagName),
    createTextNode: data => new FakeText(document, String(data)),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new FakeElement(document, 'div', id));
      return elements.get(id);
    },
  };
  document.body = new FakeElement(document, 'body');
  return document;
}

module.exports = { createDocument };
