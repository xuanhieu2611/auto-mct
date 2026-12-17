// A panel's only way to main: its account's tab number and plain-data calls about that account's game view.
// Main tells which account from the sender, so the panel can't name another one.
const { contextBridge, ipcRenderer } = require('electron');

const TAB_ID_ARG = '--mct-tab-id=';
const tabId = Number(process.argv.find(arg => arg.startsWith(TAB_ID_ARG))?.slice(TAB_ID_ARG.length));

contextBridge.exposeInMainWorld('mctBridge', {
  tabId,
  url: () => ipcRenderer.invoke('panel:url'),
  run: ({ code, documentId }) => ipcRenderer.invoke('panel:run', {
    code: String(code),
    documentId: documentId == null ? undefined : String(documentId),
  }),
  storageGet: (area, keys) => ipcRenderer.invoke('panel:storage-get', String(area), keys == null ? null : Array.from(keys, String)),
  storageSet: (area, items) => ipcRenderer.invoke('panel:storage-set', String(area), items),
});
