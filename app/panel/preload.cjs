// The window's one panel's only way to main: the app's version, the shown account's storage, and plain commands to
// that account's sessions in the session host. Main checks each command against the account and showing it was
// rendered for, and nothing here runs script text in the game.
const { contextBridge, ipcRenderer } = require('electron');

const VERSION_ARG = '--mct-version=';
const version = String(process.argv.find(arg => arg.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? '');
const keyList = keys => (keys == null ? null : Array.from(keys, String));

contextBridge.exposeInMainWorld('mctBridge', {
  version,
  // Sent, not invoked, so commands and main's showings, updates, and replies keep their order.
  ready: () => ipcRenderer.send('panel:ready'),
  sessionCommand: ({ accountId, view, id, session, action, args }) => ipcRenderer.send('panel:session-command', {
    accountId: String(accountId),
    view: Number(view),
    id: Number(id),
    session: String(session),
    action: String(action),
    args: Array.isArray(args) ? args : [],
  }),
  onMessage: (listener) => {
    ipcRenderer.on('panel:message', (_event, message) => listener(message));
  },
  storageGet: (accountId, area, keys) => ipcRenderer.invoke('panel:storage-get', String(accountId), String(area), keyList(keys)),
  storageSet: (accountId, area, items) => ipcRenderer.invoke('panel:storage-set', String(accountId), String(area), items),
});
