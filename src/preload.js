'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  onCmd: (cb) => ipcRenderer.on('pet:cmd', (e, msg) => cb(msg)),
  result: (id, ok, result, error) => ipcRenderer.send('pet:cmd-result', { id, ok, result, error }),
  setOver: (over) => ipcRenderer.send('pet:ignore-mouse', over),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  ready: (info) => ipcRenderer.send('pet:ready', info),
  event: (type, payload) => ipcRenderer.send('pet:event', { type, payload }),
  contextMenu: () => ipcRenderer.send('pet:context-menu'),
  log: (msg) => ipcRenderer.send('pet:log', String(msg)),
  openPanel: () => ipcRenderer.send('pet:open-panel'),
  runCommand: (cmd) => ipcRenderer.invoke('pet:run-command', cmd),
  onResize: (cb) => ipcRenderer.on('pet:resize', (e, size) => cb(size)),
  onCursor: (cb) => ipcRenderer.on('pet:cursor', (e, p) => cb(p)),
  onLayer: (cb) => ipcRenderer.on('pet:layer', (e, s) => cb(s)),
  onEventAck: (cb) => ipcRenderer.on('pet:event-ack', (e, id) => cb(id)),
});
