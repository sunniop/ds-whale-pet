(() => {
  const $ = id=>document.getElementById(id);
  const hour = new Date().getHours();
  $('greeting').textContent = hour<6?'夜深了，慢慢来':hour<12?'早安，今天想聊什么？':hour<18?'下午好，来聊一会儿吧':'晚上好，今天过得怎样？';
  const store = {
    getItem(k) {try {return localStorage.getItem(k);} catch {return null;}},
    setItem(k,v) {try {localStorage.setItem(k,v);} catch { $('pin').textContent='仅本次有效'; }}
  };
  function theme(name) {
    const v = window.whaleTheme ? window.whaleTheme.set(name) : (store.setItem('whale.theme',name), name);
    $('theme').textContent = v==='pink'?'樱花粉 ⇄':'海盐蓝 ⇄';
    return v;
  }
  theme(window.whaleTheme ? window.whaleTheme.get() : (store.getItem('whale.theme')==='pink'?'pink':'blue'));
  $('theme').onclick = ()=>theme((window.whaleTheme ? window.whaleTheme.get() : store.getItem('whale.theme'))==='pink'?'blue':'pink');
  const icons = ['M4 4h16v12H9l-5 4z M8 9h8 M8 12h4','M12 2a10 10 0 1 0 .1 0 M8 9v1 M16 9v1 M8 14q4 5 8 0','M7 4l12 8-12 8z','M12 3a9 9 0 1 0 .1 0 M12 7v6l4 2','M3 10v4 M7 6v12 M12 3v18 M17 6v12 M21 10v4','M4 7h5m4 0h7M4 17h10m4 0h2M9 5h4v4H9zM14 15h4v4h-4z'];
  document.querySelectorAll('.tab').forEach((b,i)=>b.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[i]+'"/></svg>'));
  let saved = [], recent = [];
  try { saved = JSON.parse(store.getItem('whale.lines')||'[]'); } catch {}
  function rows(id, entries) {
    const el = $(id);
    el.replaceChildren();
    if (!entries.length) el.textContent = id==='recent'?'本次打开面板后发送的气泡会出现在这里。':'收藏后，点句子即可填入输入框。';
    for (const line of entries) {
      const row = document.createElement('div'), btn = document.createElement('button');
      btn.textContent = line;
      btn.onclick = ()=>{ $('textPet').value=line; $('textPet').focus(); };
      row.append(btn);
      if (id==='favorites') {
        const del = document.createElement('button');
        del.textContent='×'; del.title='移除收藏';
        del.onclick=()=>persist(saved.filter(s=>s!==line));
        row.append(del);
      }
      el.append(row);
    }
  }
  function persist(lines) {
    saved = lines;
    store.setItem('whale.lines',JSON.stringify(saved));
    rows('favorites',saved);
  }
  $('pin').onclick = ()=>{
    const line = $('textPet').value.trim();
    if (!line) return $('textPet').focus();
    persist([line,...saved.filter(s=>s!==line)]);
  };
  $('erase').onclick = ()=>rows('recent',recent=[]);
  window.addEventListener('whale:said',e=>rows('recent',recent=[e.detail,...recent.filter(s=>s!==e.detail)].slice(0,5)));
  rows('favorites',saved);
  rows('recent',recent);
  function sync() {
    $('provider').hidden = $('engine').value!=='api';
    $('speedVal').textContent = Number($('speed').value).toFixed(2)+'×';
    $('volumeVal').textContent = $('volume').value+'%';
  }
  $('voicePage').oninput = sync;
  const fields = ['engine','url','model','voice','volume','speed','ai','bubble'];
  const property = id=>$(id).type==='checkbox'?'checked':'value';
  function status(msg) { $('voiceStatus').textContent=msg; }
  function render(c) {
    for (const id of fields) $(id)[property(id)] = c[id];
    $('speechKey').value='';
    $('clear').checked=false;
    $('speechKey').placeholder=c.hasKey?'已加密保存，留空沿用':'本地服务可留空';
    status(c.status);
    sync();
  }
  window.panel.speechStatus(status);
  window.panel.speech('get').then(render);
  async function save(test) {
    const data = {key:$('speechKey').value,clear:$('clear').checked};
    for (const id of fields) data[id]=$(id)[property(id)];
    const result = await window.panel.speech('save',data);
    if (result.error) return status(result.error);
    render(result);
    if (test) await window.panel.speech('test');
  }
  $('saveVoice').onclick=()=>save(false);
  $('testVoice').onclick=()=>save(true);
  $('stopVoice').onclick=$('silence').onclick=()=>window.panel.speech('stop');
})();
