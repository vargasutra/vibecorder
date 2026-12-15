'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibecorder', {
  startNewRecording: (options) => ipcRenderer.invoke('ui:new-recording', options),
  startNewSnip: (options) => ipcRenderer.invoke('ui:new-snip', options),
  repeatLastCapture: (options) => ipcRenderer.invoke('ui:repeat-last-capture', options),
  getRepeatState: () => ipcRenderer.invoke('capture:get-repeat-state'),
  setHudState: (state) => ipcRenderer.invoke('ui:set-hud-state', state),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  saveSnipAs: () => ipcRenderer.invoke('snip:save-as'),
  openSnipFolder: () => ipcRenderer.invoke('snip:open-folder'),
  copySnipImage: () => ipcRenderer.invoke('snip:copy-image'),
  openSnipEditor: () => ipcRenderer.invoke('editor:open'),
  saveVideoAs: () => ipcRenderer.invoke('video:save-as'),
  copyVideoFile: () => ipcRenderer.invoke('video:copy-file'),
  createAgentBundle: (options) => ipcRenderer.invoke('agent:create-bundle', options),
  openVideoFolder: () => ipcRenderer.invoke('video:open-folder'),
  retryFinalize: () => ipcRenderer.invoke('video:retry-finalize'),
  copyPrompt: (payload) => ipcRenderer.invoke('prompt:copy', payload),
  copyFilePath: (filePath) => ipcRenderer.invoke('file:copy-path', filePath),
  getRecoveryState: () => ipcRenderer.invoke('recovery:get-state'),
  recoverRecording: () => ipcRenderer.invoke('recovery:recover'),
  discardRecovery: () => ipcRenderer.invoke('recovery:discard'),
  getHotkeyState: () => ipcRenderer.invoke('hotkeys:get-state'),
  setHotkey: (action, accelerator) => ipcRenderer.invoke('hotkeys:set', action, accelerator),
  resetHotkeys: () => ipcRenderer.invoke('hotkeys:reset'),
  setHotkeysSuspended: (suspended) => ipcRenderer.invoke('hotkeys:set-suspended', suspended),
  transcribeWav: (audioBuffer) => ipcRenderer.invoke('dictation:transcribe', audioBuffer),
  retryTranscription: (wavPath) => ipcRenderer.invoke('dictation:retry', wavPath),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('app-event', listener);
    return () => ipcRenderer.removeListener('app-event', listener);
  },
});
