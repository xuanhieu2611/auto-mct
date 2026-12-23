// The Phím tắt card's only way to main.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mctShortcuts', {
  mac: process.platform === 'darwin',
  close: () => ipcRenderer.send('shortcuts:close'),
});
