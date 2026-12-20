// The app's stand-in for the Chrome subset the shared extension code reaches through `api`.
// Pure: no electron import. Each account's sessions use one in the session host (app/sessions.mjs), and a panel
// uses one for its storage and version (app/panel/host.mjs). It reaches main only through `bridge`:
// - tabId: this account's tab number.
// - version: the app's version, which is also the extension's.
// - url(): the game view's current URL.
// - run({ code, documentId }): runs code in the game view's main world and resolves { documentId, result },
//   or rejects when documentId is given and isn't the current document.
// - inject({ files, documentId }): runs extension files in the game view's extension world, the same way.
// - connect({ portId, documentId, name }), postMessage(portId, message), disconnect(portId): a port to the game page.
// - onPort(listener): calls listener({ type: 'message', portId, message }) or ({ type: 'disconnect', portId, error }).
// - storageGet(area, keys): resolves the stored items for keys, an array of strings, or every item for null.
// - storageSet(area, items): stores items.
// - team: in the session host only, this account's member of the coordination channel (app/team.mjs).
// The panel's bridge for an account has only version and storage: the game calls, ports, and team belong to the session host.

// As main's relay reports a port no page took. Shared with app/ports.mjs, which a panel can't load.
const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

function createEvent() {
  const listeners = [];
  return {
    event: { addListener: listener => { listeners.push(listener); } },
    fire: (...args) => { for (const listener of [...listeners]) listener(...args); },
  };
}

function createStorageArea(bridge, area) {
  return {
    // Chrome's key forms: a string, an array, an object of defaults, or null or undefined for everything.
    async get(keys) {
      if (keys == null) return bridge.storageGet(area, null);
      if (typeof keys === 'string') return bridge.storageGet(area, [keys]);
      if (Array.isArray(keys)) return bridge.storageGet(area, keys);
      const stored = await bridge.storageGet(area, Object.keys(keys));
      return { ...keys, ...stored };
    },
    async set(items) {
      await bridge.storageSet(area, items);
    },
  };
}

export function createChromeApi(bridge) {
  // The manifest's version only, which the panel names in a copied log.
  const runtime = { lastError: undefined, getManifest: () => ({ version: bridge.version }) };
  // Open ports by ID: { port, onMessage, onDisconnect }.
  const ports = new Map();
  let nextPortId = 1;

  // Ends a port from the other side. Chrome sets lastError only while onDisconnect runs.
  function ended(portId, error) {
    const entry = ports.get(portId);
    if (!entry) return;
    ports.delete(portId);
    runtime.lastError = error ? { message: error } : undefined;
    try {
      entry.onDisconnect.fire(entry.port);
    } finally {
      runtime.lastError = undefined;
    }
  }

  bridge.onPort?.(({ type, portId, message, error }) => {
    if (type === 'message') ports.get(portId)?.onMessage.fire(message);
    else if (type === 'disconnect') ended(portId, error);
  });

  return {
    runtime,
    // Not part of Chrome. The app turns off timer throttling, so a hidden game view keeps full speed,
    // and the shared code lets routines start or go on there. `team` lets an account's routines read and wait for
    // its teammates' state; shared code reaches it through teamOf(api) in extension/runner/team.mjs.
    host: { hiddenPagesRunFullSpeed: true, ...(bridge.team ? { team: bridge.team } : {}) },
    tabs: {
      async query() {
        return [{ id: bridge.tabId, url: await bridge.url(), active: true }];
      },
      // Main relays the port to the game page, where an injected script takes it with runtime.onConnect.
      connect(tabId, { documentId, name = '' } = {}) {
        const portId = nextPortId++;
        const onMessage = createEvent();
        const onDisconnect = createEvent();
        const port = {
          name,
          postMessage(message) {
            if (!ports.has(portId)) throw new Error('Attempting to use a disconnected port object');
            bridge.postMessage(portId, message);
          },
          // Only the other side hears of it, as in Chrome.
          disconnect() {
            if (ports.delete(portId)) bridge.disconnect(portId);
          },
          onMessage: onMessage.event,
          onDisconnect: onDisconnect.event,
        };
        ports.set(portId, { port, onMessage, onDisconnect });
        // Chrome ends a port to another tab on the next macrotask, with lastError set.
        if (tabId !== bridge.tabId) setTimeout(() => ended(portId, NO_RECEIVER), 0);
        else bridge.connect({ portId, documentId, name });
        return port;
      },
    },
    scripting: {
      // Extension files run in the game page's extension world. Functions run in its main world and must be
      // self-contained: the code is the function's source called with its JSON arguments.
      async executeScript({ target, func, args, files }) {
        if (files) {
          const reply = await bridge.inject({ files, documentId: target?.documentIds?.[0] });
          return [{ documentId: reply.documentId, result: reply.result }];
        }
        const code = `(${func.toString()})(...${JSON.stringify(args ?? [])})`;
        const reply = await bridge.run({ code, documentId: target?.documentIds?.[0] });
        return [{ documentId: reply.documentId, result: reply.result }];
      },
    },
    storage: {
      local: createStorageArea(bridge, 'local'),
      session: createStorageArea(bridge, 'session'),
    },
    permissions: {
      contains: async () => true,
      request: async () => true,
    },
  };
}
