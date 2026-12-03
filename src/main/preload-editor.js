'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibecorderEditor', {
  getState: () => ipcRenderer.invoke('editor:get-state'),
  finish: (dataUrl, copyToClipboard) => ipcRenderer.invoke('editor:finish', dataUrl, copyToClipboard),
  close: () => ipcRenderer.invoke('editor:close'),
});
