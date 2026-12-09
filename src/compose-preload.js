'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('compose', {
  run: (cmd) => ipcRenderer.invoke('pet:run-command', cmd),
  close: () => ipcRenderer.send('pet:close-compose'),
  fit: (height) => ipcRenderer.send('compose:fit', height),
  dshState: () => ipcRenderer.invoke('pet:dsh-state'),
  dshSay: (text, opts) => ipcRenderer.invoke('pet:dsh-say', text, opts || {}),
  wsOpen: (id) => ipcRenderer.invoke('pet:pick-open', id),
  select: (sessionId, workspaceId) => ipcRenderer.invoke('pet:dsh-select', sessionId, workspaceId),
  aiSay: (text) => ipcRenderer.invoke('pet:ai-say', text),
  onMode: (cb) => ipcRenderer.on('compose:mode', (e, m) => cb(m)),
});
