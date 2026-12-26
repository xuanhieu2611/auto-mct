// The extension's injected scripts in the app, end to end: a session's Chrome stand-in, main's port relay and
// storage, the game preload, and the real extension files, joined by fake IPC that delivers in order, later.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const root = join(__dirname, '..', '..');
const preloadSource = readFileSync(join(root, 'app', 'game', 'preload.cjs'), 'utf8');
const modules = Promise.all([
  import('../../app/host/chrome-api.mjs'),
  import('../../app/ports.mjs'),
  import('../../app/documents.mjs'),
  import('../../app/extension-scripts.mjs'),
  import('../../app/storage.mjs'),
  import('../../extension/game/watch-skill-notices.mjs'),
  import('../../extension/game/watch-pk-key.mjs'),
  import('../../extension/game/broadcast-filter.mjs'),
]).then(loaded => Object.assign({}, ...loaded));
const later = fn => setImmediate(fn);
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

const notice = name => ({ nodeType: 1, isConnected: true, matches: () => true, closest() { return this; },
  querySelectorAll: () => [], getClientRects: () => [1], textContent: `Độ luyện ${name} đã đạt tối đa, hãy thăng cấp!` });

// The game page's extension world: just enough DOM for skill-notices.js and broadcast-filter.js.
function gamePage(api, key) {
  const handlers = {};
  const observers = [];
  const rootAttributes = new Set();
  const feed = { children: [] };
  const ui = { querySelector: () => feed };
  const lines = [];
  const document = {
    visibilityState: 'visible',
    activeElement: null,
    body: { append: node => lines.push(node) },
    documentElement: { toggleAttribute: (name, on) => (on ? rootAttributes.add(name) : rootAttributes.delete(name)) },
    head: { append() {} },
    createElement: () => ({ textContent: '', style: {}, remove() { if (lines.includes(this)) lines.splice(lines.indexOf(this), 1); } }),
    getElementById: id => (id === 'ui' ? ui : null),
    querySelectorAll: () => [notice('Already ready')],
  };
  const context = vm.createContext({
    [key]: api,
    setTimeout, clearTimeout,
    chrome: { builtIn: true },
    location: { pathname: '/choi/' },
    document,
    window: { addEventListener(name, fn) { handlers[name] = fn; }, removeEventListener(name) { delete handlers[name]; } },
    MutationObserver: class {
      constructor(fn) { this.fn = fn; observers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.target = null; }
    },
  });
  return {
    context, handlers, document, lines,
    mutate: records => { for (const observer of observers) if (observer.target === document.documentElement) observer.fn(records); },
    hiding: () => rootAttributes.has('data-mct-hide-broadcasts'),
  };
}

async function app() {
  const m = await modules;
  const documents = m.createDocumentIds('a1');
  documents.navigated();
  const storage = { local: m.createStorageArea(), session: m.createStorageArea() };

  // Main to the game page, and the game preload's IPC.
  const gameListeners = new Map();
  const toGame = (channel, ...args) => later(() => { for (const fn of gameListeners.get(channel) ?? []) fn({}, ...args); });
  let hostListener;
  const toHost = (channel, portId, payload) => later(() => hostListener(channel === 'port:message'
    ? { type: 'message', portId, message: payload } : { type: 'disconnect', portId, error: payload }));
  const ports = m.createPortRelay({ documents, toHost, toGame });
  const fromGame = { 'game:port-message': ports.gameMessage, 'game:port-disconnect': ports.gameDisconnect, 'game:port-refuse': ports.gameRefused };
  const ipcRenderer = {
    on: (channel, fn) => gameListeners.set(channel, [...gameListeners.get(channel) ?? [], fn]),
    send: (channel, ...args) => later(() => fromGame[channel](...args)),
    async invoke(channel, keys) {
      assert.equal(channel, 'game:storage-get');
      return storage.local.get(keys);
    },
  };
  let exposed;
  vm.runInNewContext(preloadSource, {
    require: () => ({ ipcRenderer, contextBridge: { exposeInIsolatedWorld: (world, key, api) => { exposed = { world, key, api }; } } }),
  });
  assert.equal(exposed.world, m.EXTENSION_WORLD);
  const page = gamePage(exposed.api, exposed.key);

  // The session host's bridge, doing what main does for each call.
  const bridge = {
    tabId: 7,
    url: async () => 'https://h5.mongchiton.vn/choi/',
    run: async () => assert.fail('no main-world code is expected'),
    async inject({ files, documentId }) {
      const current = documents.claim(documentId);
      for (const { code } of await m.loadExtensionScripts(join(root, 'extension'), files)) vm.runInContext(code, page.context);
      return { documentId: current, result: undefined };
    },
    connect: request => later(() => ports.connect(request)),
    postMessage: (portId, message) => later(() => ports.hostMessage(portId, message)),
    disconnect: portId => later(() => ports.hostDisconnect(portId)),
    onPort: (listener) => { hostListener = listener; },
    storageGet: async (area, keys) => storage[area].get(keys),
    async storageSet(area, items) {
      const changes = await storage[area].set(items);
      if (area === 'local' && Object.keys(changes).length) toGame('storage:changed', changes, area);
    },
  };
  const api = m.createChromeApi(bridge);
  return { m, api, page, ports, documents, target: { tabId: 7, documentId: 'a1:1' } };
}

function watcher() {
  const notices = [];
  const stops = [];
  return { notices, stops, handlers: { onNotice: name => notices.push(name), onStop: reason => stops.push(reason) } };
}

test('the skill-notice watcher reports new training notices to the panel and stops on pagehide', async () => {
  const { m, api, page, target } = await app();
  const w = watcher();
  const close = await m.watchSkillNotices(api, target, w.handlers);
  assert.equal(typeof close, 'function');
  page.mutate([{ target: notice('Already ready'), addedNodes: [notice('Just trained')] }]);
  await settle();
  assert.deepEqual(w.notices, ['Just trained']);

  page.handlers.pagehide();
  await settle();
  assert.deepEqual(w.stops, ['Trang game đã bị đóng hoặc chuyển đi.']);
});

test('one panel watches at a time, and closing frees the page for the next', async () => {
  const { m, api, target } = await app();
  const close = await m.watchSkillNotices(api, target, watcher().handlers);
  await assert.rejects(m.watchSkillNotices(api, target, watcher().handlers), { message: 'Một bảng khác đang theo dõi tab game này.' });
  close();
  await settle();
  const again = await m.watchSkillNotices(api, target, watcher().handlers);
  again();
});

test('a new page ends the watch for the panel', async () => {
  const { m, api, ports, target } = await app();
  const w = watcher();
  await m.watchSkillNotices(api, target, w.handlers);
  ports.pageGone();
  await settle();
  assert.deepEqual(w.stops, ['Tab game đã ngắt kết nối.']);
});

test('a stopped session host ends the watch for the page, so the next host can watch', async () => {
  const { m, api, ports, target } = await app();
  await m.watchSkillNotices(api, target, watcher().handlers);
  ports.hostGone();
  await settle();
  const close = await m.watchSkillNotices(api, target, watcher().handlers);
  close();
});

test('a watch aimed at an old page is refused before anything runs there', async () => {
  const { m, api, page, documents } = await app();
  const old = documents.current();
  documents.navigated();
  await assert.rejects(m.watchSkillNotices(api, { tabId: 7, documentId: old }, watcher().handlers), /No document/);
  assert.equal(page.context.__mctSkillNoticeObserver, undefined);
});

test('a port the page has no listener for ends with Chrome\'s error', async () => {
  const { api } = await app();
  const port = api.tabs.connect(7, { name: 'mct-skill-notices' });
  const lastError = await new Promise(resolve => port.onDisconnect.addListener(() => resolve(api.runtime.lastError)));
  assert.deepEqual(lastError, { message: 'Could not establish connection. Receiving end does not exist.' });
});

test('Tab in the game reaches the session, but not while typing, with other keys held, or once the watch ends', async () => {
  const { m, api, page, ports } = await app();
  let presses = 0;
  const stops = [];
  const watch = await m.watchPkKey(api, { onPress: () => { presses++; }, onStop: reason => stops.push(reason) });
  const field = { closest: () => ({}) };
  const map = { closest: () => null };
  const tab = (data = {}) => {
    let prevented = false;
    page.handlers.keydown?.({ isTrusted: true, code: 'Tab', target: map, preventDefault: () => { prevented = true; }, ...data });
    return prevented;
  };
  assert.equal(tab(), true, 'the focus stays on the game');
  assert.equal(tab({ repeat: true }), true);
  for (const data of [{ isTrusted: false }, { code: 'KeyT' }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { target: field }]) {
    assert.equal(tab(data), false, JSON.stringify(data));
  }
  page.document.activeElement = field;
  assert.equal(tab(), false);
  page.document.activeElement = null;
  await settle();
  assert.equal(presses, 1);

  watch.say('Hãy dừng nó trước.');
  await settle();
  assert.deepEqual(page.lines.map(({ textContent }) => textContent), ['Hãy dừng nó trước.']);
  watch.hush();
  await settle();
  assert.deepEqual(page.lines, []);
  assert.equal(await watch.current(), true);

  watch.close();
  await settle();
  assert.equal(tab(), false);
  const again = await m.watchPkKey(api, { onPress: () => {}, onStop: reason => stops.push(reason) });
  ports.pageGone();
  await settle();
  assert.deepEqual(stops, ['Tab game đã ngắt kết nối.']);
  again.close();
});

test('the broadcast filter reads the saved switch and follows the panel\'s changes', async () => {
  const { m, api, page } = await app();
  await api.storage.local.set({ hideBroadcasts: false });
  assert.equal(await m.attachBroadcastFilter(api), true);
  await settle();
  assert.equal(page.hiding(), false);
  await api.storage.local.set({ hideBroadcasts: true });
  await settle();
  assert.equal(page.hiding(), true);
  await api.storage.local.set({ hideBroadcasts: true, unrelated: 1 });
  await api.storage.session.set({ hideBroadcasts: false });
  await settle();
  assert.equal(page.hiding(), true);
});
