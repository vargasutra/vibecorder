'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recorderBridge', {
  onCommand: (callback) => {
    ipcRenderer.on('recorder-command', (_event, message) => callback(message));
  },
  sendResponse: (id, response) => ipcRenderer.send('recorder-response', { id, ...response }),
  sendChunk: (sessionId, buffer) => ipcRenderer.send('recorder-file-chunk', { sessionId, buffer }),
  sendEvent: (sessionId, name, data) => ipcRenderer.send('recorder-event', { sessionId, name, data }),
  prepareCapture: (displayId, displayIndex, withSystemAudio) => ipcRenderer.invoke('capture-prepare', {
    displayId,
    displayIndex,
    withSystemAudio,
  }),
});
