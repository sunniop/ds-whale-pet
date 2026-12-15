'use strict';
const fs = require('fs');
const path = require('path');

function endpoint(value) {
  const url = new URL(value);
  if (url.username || url.password || url.hash || url.search ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' &&
      ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) throw Error();
  return url.href;
}

async function synthesize(config, input, key, signal) {
  const headers = {'Content-Type':'application/json'};
  if (key) headers.Authorization = 'Bearer ' + key;
  const response = await fetch(endpoint(config.url), {
    method:'POST', headers, signal, redirect:'error',
    body:JSON.stringify({input, model:config.model, voice:config.voice, speed:config.speed, response_format:'mp3'})
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  const chunks = [];
  let size = 0;
  for await (const bytes of response.body) {
    size += bytes.length;
    if (size > 12*1024*1024) throw Error('音频超过 12 MB');
    chunks.push(bytes);
  }
  if (!size) throw Error('没有收到音频');
  return Buffer.concat(chunks);
}

function install({ipcMain, safeStorage, dir, pet, panel}) {
  const file = path.join(dir,'speech.json');
  let config = {engine:'system',speed:1, volume:80, url:'http://127.0.0.1:8880/v1/audio/speech',
    model:'kokoro',voice:'zf_xiaobei',bubble:false,ai:false};
  try { Object.assign(config, JSON.parse(fs.readFileSync(file,'utf8'))); } catch {}
  const send = (w, channel, data) => {
    if (w && !w.isDestroyed()) w.webContents.send(channel,data);
  };
  let id = 0, pending, status = '就绪';
  function report(message) {
    status = message;
    send(panel(),'speech:status',message);
  }
  function stop() {
    id++;
    pending?.abort();
    send(pet(),'speech:play',{id});
  }
  async function speak(value, source) {
    if (source && !config[source]) return;
    const text = Array.from(String(value || '').trim()).slice(0,300).join('');
    if (!text) return;
    stop();
    const job = id, controller = pending = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),30000);
    try {
      report('正在准备语音…');
      const data = {id, text, speed:config.speed, volume:config.volume/100};
      if (config.engine === 'api') {
        const token = config.secret ? safeStorage.decryptString(Buffer.from(config.secret,'base64')) : '';
        data.audio = await synthesize(config,text,token,controller.signal);
      }
      if (job === id) send(pet(),'speech:play',data);
    } catch (e) {
      if (job === id) report(/^HTTP |^音频|^没有收到/.test(e.message) ? e.message :
        controller.signal.aborted ? '合成超时，请稍后重试' : '合成失败，请检查服务地址、密钥与网络');
    } finally {clearTimeout(timeout);}
  }
  ipcMain.on('speech:result',(e,r)=>{
    if (e.sender === pet()?.webContents && r.id === id) report(r.message);
  });
  ipcMain.handle('speech:control', (e,op,p={})=>{
    if (e.sender !== panel()?.webContents) return;
    if (op === 'stop') {stop(); report('已停止');}
    if (op === 'save') {
      const next = {...config,engine:p.engine === 'api'?'api':'system',ai:!!p.ai,bubble:!!p.bubble,
        speed:Math.min(1.5,Math.max(.5,Number(p.speed)||1)),volume:Math.min(100,Math.max(0,Number(p.volume)||0))};
      try {
        if (p.clear) delete next.secret;
        if (next.engine === 'api') {
          next.url = endpoint(p.url);
          next.model = p.model.trim();
          next.voice = p.voice.trim();
          if (!next.model || !next.voice) return {error:'请填写模型和音色'};
          if (next.url !== config.url && config.secret && !p.key && !p.clear)
            return {error:'地址变更，请重新输入密钥或勾选清除密钥'};
          if (p.key) {
            if (!safeStorage.isEncryptionAvailable()) return {error:'系统加密不可用，未保存密钥'};
            next.secret = safeStorage.encryptString(p.key.trim()).toString('base64');
          }
        }
        fs.mkdirSync(dir,{recursive:true});
        fs.writeFileSync(file,JSON.stringify(next),{mode:0o600});
        stop(); config = next; report('设置已保存');
      } catch {return {error:'无法保存。请检查地址格式或数据目录权限'};}
    }
    if (op === 'test') speak('你好呀，我是鲸鱼娘。今天想和我一起做点什么？');
    const {secret,...fields} = config;
    return {...fields,hasKey:!!secret,status};
  });
  return speak;
}
module.exports = {install,endpoint,synthesize};
