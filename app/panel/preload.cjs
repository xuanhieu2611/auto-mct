// A panel's only way to main: its account's tab number, its storage, and plain commands to its account's
// sessions in the session host. Main tells which account from the sender, so the panel can't name another one,
// and nothing here runs script text in the game.
const { contextBridge, ipcRenderer } = require('electron');

const TAB_ID_ARG = '--mct-tab-id=';
const VERSION_ARG = '--mct-version=';
const tabId = Number(process.argv.find(arg => arg.startsWith(TAB_ID_ARG))?.slice(TAB_ID_ARG.length));
const version = String(process.argv.find(arg => arg.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? '');

contextBridge.exposeInMainWorld('mctBridge', {
  tabId,
  version,
  // Sent, not invoked, so commands and the host's updates and replies keep their order.
  attachSessions: () => ipcRenderer.send('panel:session-attach'),
  sessionCommand: ({ id, session, action, args }) => ipcRenderer.send('panel:session-command', {
    id: Number(id),
    session: String(session),
    action: String(action),
    args: Array.isArray(args) ? args : [],
  }),
  onSession: (listener) => {
    ipcRenderer.on('session:message', (_event, message) => listener(message));
  },
  storageGet: (area, keys) => ipcRenderer.invoke('panel:storage-get', String(area), keys == null ? null : Array.from(keys, String)),
  storageSet: (area, items) => ipcRenderer.invoke('panel:storage-set', String(area), items),
});
