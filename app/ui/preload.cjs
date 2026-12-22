// The tab strip's only way to main: plain data in and out, no Electron objects.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mctTabs', {
  state: () => ipcRenderer.invoke('tabs:state'),
  add: () => ipcRenderer.invoke('tabs:add'),
  select: id => ipcRenderer.invoke('tabs:select', String(id)),
  rename: (id, label) => ipcRenderer.invoke('tabs:rename', String(id), String(label)),
  remove: id => ipcRenderer.invoke('tabs:remove', String(id)),
  keepAwake: on => ipcRenderer.invoke('tabs:keep-awake', Boolean(on)),
  setPanel: open => ipcRenderer.invoke('tabs:panel', Boolean(open)),
  stop: id => ipcRenderer.invoke('tabs:stop', String(id)),
  onState: (callback) => {
    ipcRenderer.on('tabs:state', (_event, state) => callback(state));
  },
});
