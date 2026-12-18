// A panel's only way to main: its account's tab number and plain-data calls about that account's game view.
// Main tells which account from the sender, so the panel can't name another one.
const { contextBridge, ipcRenderer } = require('electron');

const TAB_ID_ARG = '--mct-tab-id=';
const VERSION_ARG = '--mct-version=';
const tabId = Number(process.argv.find(arg => arg.startsWith(TAB_ID_ARG))?.slice(TAB_ID_ARG.length));
const version = String(process.argv.find(arg => arg.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? '');
const documentArg = documentId => (documentId == null ? undefined : String(documentId));

contextBridge.exposeInMainWorld('mctBridge', {
  tabId,
  version,
  url: () => ipcRenderer.invoke('panel:url'),
  run: ({ code, documentId }) => ipcRenderer.invoke('panel:run', { code: String(code), documentId: documentArg(documentId) }),
  inject: ({ files, documentId }) => ipcRenderer.invoke('panel:inject', {
    files: Array.from(files, String),
    documentId: documentArg(documentId),
  }),
  // Sent, not invoked, so a port's connect, messages, and disconnect reach main in order.
  connect: ({ portId, documentId, name }) => ipcRenderer.send('panel:port-connect', {
    portId: Number(portId),
    documentId: documentArg(documentId),
    name: String(name ?? ''),
  }),
  postMessage: (portId, message) => ipcRenderer.send('panel:port-message', Number(portId), message),
  disconnect: portId => ipcRenderer.send('panel:port-disconnect', Number(portId)),
  onPort: (listener) => {
    ipcRenderer.on('port:message', (_event, portId, message) => listener({ type: 'message', portId, message }));
    ipcRenderer.on('port:disconnect', (_event, portId, error) => listener({ type: 'disconnect', portId, error }));
  },
  storageGet: (area, keys) => ipcRenderer.invoke('panel:storage-get', String(area), keys == null ? null : Array.from(keys, String)),
  storageSet: (area, items) => ipcRenderer.invoke('panel:storage-set', String(area), items),
});
