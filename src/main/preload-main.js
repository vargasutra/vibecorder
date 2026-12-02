'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibecorder', {
  startNewRecording: (options) => ipcRenderer.invoke('ui:new-recording', options),
  startNewSnip: () => ipcRenderer.invoke('ui:new-snip'),
  saveSnipAs: () => ipcRenderer.invoke('snip:save-as'),
  openSnipFolder: () => ipcRenderer.invoke('snip:open-folder'),
  copySnipImage: () => ipcRenderer.invoke('snip:copy-image'),
  saveVideoAs: () => ipcRenderer.invoke('video:save-as'),
  openVideoFolder: () => ipcRenderer.invoke('video:open-folder'),
  retryFinalize: () => ipcRenderer.invoke('video:retry-finalize'),
  copyPrompt: (text) => ipcRenderer.invoke('prompt:copy', text),
  transcribeWav: (audioBuffer) => ipcRenderer.invoke('dictation:transcribe', audioBuffer),
  retryTranscription: (wavPath) => ipcRenderer.invoke('dictation:retry', wavPath),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('app-event', listener);
    return () => ipcRenderer.removeListener('app-event', listener);
  },
});
