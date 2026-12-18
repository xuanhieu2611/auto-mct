// The app's stand-in for the Chrome subset the shared extension code reaches through `api`.
// Pure: no electron import. It runs in the panel's main world and reaches main only through `bridge`:
// - tabId: this account's tab number.
// - url(): the game view's current URL.
// - run({ code, documentId }): runs code in the game view's main world and resolves { documentId, result },
//   or rejects when documentId is given and isn't the current document.
// - storageGet(area, keys): resolves the stored items for keys, an array of strings, or every item for null.
// - storageSet(area, items): stores items.

const UNAVAILABLE = 'Not available in the app yet.';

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
  const runtime = { lastError: undefined };

  return {
    runtime,
    // Not part of Chrome. The app turns off timer throttling, so a hidden game view keeps full speed,
    // and the shared code lets routines start or go on there.
    host: { hiddenPagesRunFullSpeed: true },
    tabs: {
      async query() {
        return [{ id: bridge.tabId, url: await bridge.url(), active: true }];
      },
      // Skill-notice watching needs an extension port, which the app doesn't have yet,
      // so every port disconnects on the next macrotask with lastError set, as Chrome does for a missing listener.
      connect() {
        const onDisconnect = createEvent();
        const port = { onMessage: createEvent().event, onDisconnect: onDisconnect.event, disconnect() {} };
        setTimeout(() => {
          runtime.lastError = { message: UNAVAILABLE };
          try {
            onDisconnect.fire(port);
          } finally {
            runtime.lastError = undefined;
          }
        }, 0);
        return port;
      },
    },
    scripting: {
      // Only self-contained functions run: the code is the function's source called with its JSON arguments.
      async executeScript({ target, func, args, files }) {
        if (files) throw new Error('File injection is not available in the app yet.');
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
