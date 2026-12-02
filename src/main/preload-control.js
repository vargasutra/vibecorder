'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibecorderControl', {
  action: (action) => ipcRenderer.send('control-action', action),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('control-event', listener);
    return () => ipcRenderer.removeListener('control-event', listener);
  },
});
