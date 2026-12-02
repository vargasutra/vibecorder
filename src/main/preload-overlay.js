'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibecorderSelection', {
  getConfig: () => ipcRenderer.invoke('selection:get-config'),
  preview: (rect) => ipcRenderer.send('selection-preview', rect),
  complete: (rect) => ipcRenderer.send('selection-complete', rect),
  cancel: () => ipcRenderer.send('selection-cancel'),
  onUpdate: (callback) => {
    const listener = (_event, rect) => callback(rect);
    ipcRenderer.on('selection-update', listener);
    return () => ipcRenderer.removeListener('selection-update', listener);
  },
});
