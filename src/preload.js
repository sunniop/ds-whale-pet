'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  bubbleState: (visible, text) => ipcRenderer.send('pet:bubble-state', visible, text),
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

let playing, audioUrl, current;
ipcRenderer.on('speech:play', (_,data)=>{
  const {id,audio,text,speed,volume} = data;
  current = id;
  const report = message => {
    if (current === id) ipcRenderer.send('speech:result',{id,message});
  };
  if (playing) playing.pause();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  playing = audioUrl = null;
  window.speechSynthesis?.cancel();
  if (!text) return;
  const fail = ()=>report('播放失败，请检查音频格式或系统语音包');
  const done = ()=>report('朗读完成');
  if (audio) {
    audioUrl = URL.createObjectURL(new Blob([audio],{type:'audio/mpeg'}));
    playing = new Audio(audioUrl);
    playing.volume = volume;
    playing.onended = done;
    playing.onerror = fail;
    playing.play().then(()=>report('正在朗读')).catch(fail);
  } else {
    const synth = window.speechSynthesis;
    function start(retry) {
      if (current !== id) return;
      const voices = synth?.getVoices().filter(v=>v.localService) || [];
      if (!voices.length && retry) return setTimeout(()=>start(false),900);
      if (!voices.length) return report('未找到本地语音包，请安装系统语音或切换到 API');
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voices.find(v=>/^zh/i.test(v.lang)) || voices[0];
      u.lang = u.voice.lang;
      u.rate = speed;
      u.volume = volume;
      u.onstart = ()=>report('正在朗读 · '+u.voice.name);
      u.onend = done;
      u.onerror = fail;
      synth.speak(u);
    }
    start(true);
  }
});
