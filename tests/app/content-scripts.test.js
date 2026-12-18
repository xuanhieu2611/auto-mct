// The extension's injected scripts in the app, end to end: the panel's Chrome stand-in, main's port relay and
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
  const document = {
    visibilityState: 'visible',
    documentElement: { toggleAttribute: (name, on) => (on ? rootAttributes.add(name) : rootAttributes.delete(name)) },
    head: { append() {} },
    createElement: () => ({ textContent: '' }),
    getElementById: id => (id === 'ui' ? ui : null),
    querySelectorAll: () => [notice('Already ready')],
  };
  const context = vm.createContext({
    [key]: api,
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
    context, handlers,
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
  let panelListener;
  const toPanel = (channel, portId, payload) => later(() => panelListener(channel === 'port:message'
    ? { type: 'message', portId, message: payload } : { type: 'disconnect', portId, error: payload }));
  const ports = m.createPortRelay({ documents, toPanel, toGame });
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

  // The panel's bridge, doing what main does for each call.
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
    postMessage: (portId, message) => later(() => ports.panelMessage(portId, message)),
    disconnect: portId => later(() => ports.panelDisconnect(portId)),
    onPort: (listener) => { panelListener = listener; },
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
  assert.deepEqual(w.stops, ['The game page was closed or navigated away from.']);
});

test('one panel watches at a time, and closing frees the page for the next', async () => {
  const { m, api, target } = await app();
  const close = await m.watchSkillNotices(api, target, watcher().handlers);
  await assert.rejects(m.watchSkillNotices(api, target, watcher().handlers), { message: 'Another panel is already watching this game tab.' });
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
  assert.deepEqual(w.stops, ['The game tab disconnected.']);
});

test('a reloaded panel ends the watch for the page, so the next panel can watch', async () => {
  const { m, api, ports, target } = await app();
  await m.watchSkillNotices(api, target, watcher().handlers);
  ports.panelGone();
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
