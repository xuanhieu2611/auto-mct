// The game view's preload. It gives the extension files main injects the chrome subset content scripts use, in their
// own isolated world (see extension-scripts.mjs): ports from the account's panel and read-only storage.local.
// The game's own scripts can't reach it.
const { contextBridge, ipcRenderer } = require('electron');

// Shared with app/extension-scripts.mjs. The preload is sandboxed, so it can't import it.
const EXTENSION_WORLD = 1001;
const EXTENSION_API_KEY = 'mctExtensionApi';

function createEvent() {
  const listeners = [];
  return {
    event: { addListener: listener => { listeners.push(listener); } },
    fire: (...args) => { for (const listener of [...listeners]) listener(...args); },
    heard: () => listeners.length > 0,
  };
}

const onConnect = createEvent();
const onChanged = createEvent();
// Open ports by ID: { port, onMessage, onDisconnect }.
const ports = new Map();

// As in Chrome, a page without a runtime.onConnect listener refuses the port.
ipcRenderer.on('port:connect', (_event, { portId, name }) => {
  if (!onConnect.heard()) {
    ipcRenderer.send('game:port-refuse', portId);
    return;
  }
  const onMessage = createEvent();
  const onDisconnect = createEvent();
  const port = {
    name,
    postMessage(message) {
      if (!ports.has(portId)) throw new Error('Attempting to use a disconnected port object');
      ipcRenderer.send('game:port-message', portId, message);
    },
    // Only the other side hears of it, as in Chrome.
    disconnect() {
      if (ports.delete(portId)) ipcRenderer.send('game:port-disconnect', portId);
    },
    onMessage: onMessage.event,
    onDisconnect: onDisconnect.event,
  };
  ports.set(portId, { port, onMessage, onDisconnect });
  onConnect.fire(port);
});
ipcRenderer.on('port:message', (_event, portId, message) => ports.get(portId)?.onMessage.fire(message));
ipcRenderer.on('port:disconnect', (_event, portId) => {
  const entry = ports.get(portId);
  if (!entry) return;
  ports.delete(portId);
  entry.onDisconnect.fire(entry.port);
});
ipcRenderer.on('storage:changed', (_event, changes, area) => onChanged.fire(changes, area));

// Chrome's key forms: a string, an array, an object of defaults, or null or undefined for everything.
async function getLocal(keys) {
  if (keys == null) return ipcRenderer.invoke('game:storage-get', null);
  if (typeof keys === 'string') return ipcRenderer.invoke('game:storage-get', [keys]);
  if (Array.isArray(keys)) return ipcRenderer.invoke('game:storage-get', keys.map(String));
  const stored = await ipcRenderer.invoke('game:storage-get', Object.keys(keys));
  return { ...keys, ...stored };
}

contextBridge.exposeInIsolatedWorld(EXTENSION_WORLD, EXTENSION_API_KEY, {
  runtime: { onConnect: onConnect.event },
  storage: { local: { get: getLocal }, onChanged: onChanged.event },
});
