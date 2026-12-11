'use strict';

(() => {
  const api = window.panel;
  const els = {
    textPet: document.getElementById('textPet'),
    sendPet: document.getElementById('sendPet'),
    textDsh: document.getElementById('textDsh'),
    sendDsh: document.getElementById('sendDsh'),
    textAi: document.getElementById('textAi'),
    sendAi: document.getElementById('sendAi'),
    scale: document.getElementById('scale'),
    scaleVal: document.getElementById('scaleVal'),
    smaller: document.getElementById('smaller'),
    bigger: document.getElementById('bigger'),
    scaleReset: document.getElementById('scaleReset'),
    hide: document.getElementById('hide'),
    quit: document.getElementById('quit'),
    hint: document.getElementById('hint'),
    traySwitch: document.getElementById('traySwitch'),
  emoSwitch: document.getElementById('emoSwitch'),
  emoState: document.getElementById('emoState'),
    trayState: document.getElementById('trayState'),
    apiKey: document.getElementById('apiKey'),
    apiSave: document.getElementById('apiSave'),
    aiClear: document.getElementById('aiClear'),
    aiState: document.getElementById('aiState'),
    aiHint: document.getElementById('aiHint'),
    keyOpen: document.getElementById('keyOpen'),
    keyOverlay: document.getElementById('keyOverlay'),
    keyClose: document.getElementById('keyClose'),
    keyEye: document.getElementById('keyEye'),
    keyMsg: document.getElementById('keyMsg'),
    promptOpen: document.getElementById('promptOpen'),
    promptOverlay: document.getElementById('promptOverlay'),
    promptClose: document.getElementById('promptClose'),
    promptText: document.getElementById('promptText'),
    promptSave: document.getElementById('promptSave'),
    promptReset: document.getElementById('promptReset'),
    promptMsg: document.getElementById('promptMsg'),
    hkOpen: document.getElementById('hkOpen'),
    hkState: document.getElementById('hkState'),
    hkHint: document.getElementById('hkHint'),
    hkOverlay: document.getElementById('hkOverlay'),
    hkClose: document.getElementById('hkClose'),
    hkToggle: document.getElementById('hkToggle'),
    hkList: document.getElementById('hkList'),
    hkReset: document.getElementById('hkReset'),
    hkDone: document.getElementById('hkDone'),
    hkMsg: document.getElementById('hkMsg'),
    tabs: document.getElementById('tabs'),
    catTabs: document.getElementById('catTabs'),
    exprGrid: document.getElementById('exprGrid'),
    exprCount: document.getElementById('exprCount'),
    exprClear: document.getElementById('exprClear'),
    activeList: document.getElementById('activeList'),
    activeEmpty: document.getElementById('activeEmpty'),
    motionList: document.getElementById('motionList'),
    hkTabs: document.getElementById('hkTabs'),
    layerSwitch: document.getElementById('layerSwitch'),
    ctSwitch: document.getElementById('ctSwitch'),
    peekSwitch: document.getElementById('peekSwitch'),
    opacity: document.getElementById('opacity'),
    opacityVal: document.getElementById('opacityVal'),
    opacityReset: document.getElementById('opacityReset'),
  schSwitch: document.getElementById('schSwitch'),
  chimeSwitch: document.getElementById('chimeSwitch'),
  sitSwitch: document.getElementById('sitSwitch'),
  idleSwitch: document.getElementById('idleSwitch'),
  schHint: document.getElementById('schHint'),
    autoSwitch: document.getElementById('autoSwitch'),
    autoHint: document.getElementById('autoHint'),
    plState: document.getElementById('plState'),
    plHint: document.getElementById('plHint'),
    plCopy: document.getElementById('plCopy'),
    plLink: document.getElementById('plLink'),
    plInstall: document.getElementById('plInstall'),
    plUninstall: document.getElementById('plUninstall'),
    plModeHint: document.getElementById('plModeHint'),
    plMsg: document.getElementById('plMsg'),
    wsList: document.getElementById('wsList'),
    wsHint: document.getElementById('wsHint'),
    wsRefresh: document.getElementById('wsRefresh'),
    sessNew: document.getElementById('sessNew'),
    sessMain: document.getElementById('sessMain'),
    sessMainClear: document.getElementById('sessMainClear'),
    mainHint: document.getElementById('mainHint'),
    personaOpen: document.getElementById('personaOpen'),
    personaWrite: document.getElementById('personaWrite'),
    personaMsg: document.getElementById('personaMsg'),
    guiOpen: document.getElementById('guiOpen'),
  };

  let VERSION = '';

  const BASE_WIDTH = 520;
  let status = null;
  let scaleTimer = null;
  let mode = 'pet';
  let aiHasKey = false;
  let activeExpressions = [];
  const modeBtns = [...document.querySelectorAll('.mode-btn')];

  // 每个模式一套自己的输入框，切模式时互不串台
  const MODE_EL = {
    pet: () => [els.textPet, els.sendPet],
    dsh: () => [els.textDsh, els.sendDsh],
    ai: () => [els.textAi, els.sendAi],
  };
  function modeInput(m) {
    const [input] = MODE_EL[m] ? MODE_EL[m]() : MODE_EL.pet();
    return input;
  }
  function focusInput() {
    const input = modeInput(mode);
    if (input) input.focus();
  }

  // -------------------------------------------------------------- 表情库 --
  // 44 个表情按语义分类，名称与 pet.model3.json 的 Expressions.Name 一致
  const EXPR_CATS = {
    mood: '情绪',
    face: '神情',
    wear: '装扮',
    prop: '道具',
    whale: '鲸鱼',
  };

  const EXPRESSIONS = [
    // 情绪
    ['love', 'mood'],
    ['开心兴奋', 'mood'],
    ['心跳', 'mood'],
    ['悲伤', 'mood'],
    ['哭', 'mood'],
    ['情绪花花', 'mood'],
    ['感叹号', 'mood'],
    ['生气', 'mood'],
    ['调皮', 'mood'],
    ['阴暗', 'mood'],
    // 神情
    ['星星眼', 'face'],
    ['爱心眼', 'face'],
    ['脸红', 'face'],
    ['晕晕', 'face'],
    ['流汗', 'face'],
    ['问号', 'face'],
    ['呆呆眼', 'face'],
    ['吐舌', 'face'],
    ['吐魂', 'face'],
    ['闭眼口水', 'face'],
    ['挤', 'face'],
    // 装扮
    ['圆眼镜', 'wear'],
    ['墨镜', 'wear'],
    ['方眼镜', 'wear'],
    ['椭圆眼镜', 'wear'],
    ['头箍', 'wear'],
    ['单边马尾', 'wear'],
    ['蝴蝶结贴纸', 'wear'],
    ['兔兔贴纸', 'wear'],
    ['猫猫贴纸', 'wear'],
    // 道具
    ['手机换色', 'prop'],
    ['橡皮', 'prop'],
    ['画笔', 'prop'],
    ['深色桌布', 'prop'],
    ['点菜按下', 'prop'],
    ['巴菲', 'prop'],
    ['蛋包饭', 'prop'],
    ['撤回', 'prop'],
    ['喵喵手~喵~动画', 'prop'],
    ['魔爪', 'prop'],
    ['魔爪换色', 'prop'],
    // 鲸鱼
    ['鲸鱼', 'whale'],
    ['鲸鱼放桌上', 'whale'],
  ];

  const MOTIONS = [
    ['idle', '待机'],
    ['aidale', '重锤出击'],
    ['paopao', '吹泡泡'],
    ['spray', '鲸鱼喷水'],
    ['open', '开盖'],
    ['ketchup', '挤番茄酱'],
    ['selfie', '自拍'],
    ['selfie_quick', '快速自拍'],
  ];

  const MODE_PLACEHOLDER = {
    pet: '输入文字，让她说出来…',
    dsh: '输入文字，发送到 DSH 对话…',
    ai: '问她一句，DeepSeek 直接回答…',
  };

  // 三套输入框共用一套逻辑：每个模式只显示自己那块
  function setMode(next, focus = true) {
    mode = MODE_PLACEHOLDER[next] ? next : 'pet';
    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    document.querySelectorAll('.mode-pane').forEach((p) => p.classList.toggle('active', p.dataset.modepane === mode));
    if (focus) {
      const input = modeInput(mode);
      if (input) {
        input.focus();
        try {
          input.select();
        } catch {}
      }
    }
    requestAnimationFrame(fitHeight);
    if (mode === 'dsh') refreshWorkspaces();
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  // ------------------------------------------------------------ 分页切换 --
  function fitHeight() {
    if (!window.panel.fit) return;
    const pane = document.querySelector('.pane.active');
    if (!pane) return;
    // 标题栏 + 页签 的固定高度 + 内容实际高度 + body 上下内边距 + 底部提示行
    const head = document.querySelector('.tabs');
    const headH = head ? head.getBoundingClientRect().bottom : 96;
    const hintEl = document.querySelector('.hint');
    const hintH = hintEl ? hintEl.offsetHeight : 26;
    const bodyPad = 12 + 14;
    const h = Math.ceil(headH + pane.offsetHeight + bodyPad + hintH + 2);
    window.panel.fit(h);
  }

  function setTab(name) {
    const target = ['chat', 'expr', 'motion', 'settings'].includes(name) ? name : 'chat';
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === target));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === target));
    requestAnimationFrame(fitHeight);
  }

  els.tabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) setTab(tab.dataset.tab);
  });

  if (window.panel.onTab) {
    window.panel.onTab((name) => setTab(name));
  }

  const initialTab = new URLSearchParams(location.search).get('tab');
  if (initialTab) setTab(initialTab);

  const initialMode = new URLSearchParams(location.search).get('mode');
  if (window.panel.onMode) {
    window.panel.onMode((m) => {
      setMode(m, true);
      setTab('chat');
      hint('写点什么发给 DSH 吧～');
    });
  }

  function hint(text, ms = 2600) {
    els.hint.textContent = text;
    clearTimeout(hint.timer);
    if (ms > 0) {
      hint.timer = setTimeout(() => {
        els.hint.textContent = (VERSION ? 'v' + VERSION + ' · ' : '') + '拖动标题栏可移动面板 · Ctrl + Alt + O';
      }, ms);
    }
  }

  async function run(cmd) {
    try {
      const r = await api.cmd(cmd);
      if (!r || r.ok === false) {
        hint('操作失败：' + ((r && r.error) || '未知错误'));
        return null;
      }
      return r.result;
    } catch (e) {
      hint('操作失败：' + (e && e.message ? e.message : e));
      return null;
    }
  }

  function applyScale(percent, save = true) {
    const value = Math.min(180, Math.max(50, Math.round(percent)));
    els.scale.value = String(value);
    els.scaleVal.textContent = value + '%';
    clearTimeout(scaleTimer);
    scaleTimer = setTimeout(async () => {
      const r = await run({ action: 'scale', value: value / 100 });
      // 屏幕装不下时主进程会把比例压回来，滑块跟着回到真实值
      if (r && typeof r.percent === 'number' && r.percent !== value) {
        els.scale.value = String(r.percent);
        els.scaleVal.textContent = r.percent + '%';
      }
      await refresh();
    }, save ? 120 : 0);
  }

  async function refresh() {
    status = await api.status();
    if (api.autolaunch && els.autoSwitch) {
      api.autolaunch().then((r) => {
        const on = !!(r && r.on);
        els.autoSwitch.classList.toggle('on', on);
        els.autoSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
        if (els.autoHint) els.autoHint.textContent = on ? '开机后自动出现在右下角' : '开机后不会自动启动';
      }).catch(() => {});
    }
    if (api.schedule) api.schedule().then((s) => s && renderSchedule(s)).catch(() => {});
    if (api.emotion) renderEmotion();
    if (!status || !status.window) return;
    const raw = Math.round((status.window.width / BASE_WIDTH) * 100);
    const percent = Math.max(50, Math.min(180, Math.round(raw / 5) * 5));
    els.scale.value = String(percent);
    els.scaleVal.textContent = percent + '%';
    const trayOn = status.trayKeys !== false;
    els.trayState.textContent = trayOn ? '开启' : '关闭';
    if (els.traySwitch) {
      els.traySwitch.classList.toggle('on', trayOn);
      els.traySwitch.setAttribute('aria-checked', trayOn ? 'true' : 'false');
    }
    activeExpressions = (status.activeExpressions || []).slice();
    renderExpressions();
    renderActiveTags();
    renderLayer(status);
  }

  async function refreshAi() {
    try {
      const s = await api.aiStatus();
      aiHasKey = !!(s && s.hasKey);
      els.aiState.textContent = aiHasKey ? '已保存' : '未设置';
      els.aiHint.textContent = aiHasKey
        ? '正在用 ' + (s.model || 'deepseek-chat') + ' · Key 只在本机 data\\secret.json'
        : '配上 DeepSeek 官网 Key，就能用「API 直连」直接和她聊天。';
    } catch (e) {
      els.aiHint.textContent = '读取 Key 状态失败：' + (e && e.message ? e.message : e);
    }
  }

  function keyMsg(text, ok) {
    els.keyMsg.textContent = text || '';
    els.keyMsg.classList.toggle('ok', !!ok);
  }

  function openKey(msg) {
    els.keyOverlay.classList.remove('hidden');
    els.keyOverlay.setAttribute('aria-hidden', 'false');
    els.apiKey.value = '';
    els.apiKey.type = 'password';
    els.keyEye.textContent = '👁';
    keyMsg(msg || '');
    setTimeout(() => els.apiKey.focus(), 60);
  }

  function closeKey() {
    els.keyOverlay.classList.add('hidden');
    els.keyOverlay.setAttribute('aria-hidden', 'true');
    els.apiKey.value = '';
    els.apiKey.type = 'password';
    keyMsg('');
    focusInput();
  }

  els.keyOpen.addEventListener('click', () => openKey(aiHasKey ? '已经在用：' + els.aiState.textContent.replace('已保存 ', '') : ''));
  els.keyClose.addEventListener('click', closeKey);
  els.keyOverlay.addEventListener('click', (e) => {
    if (e.target === els.keyOverlay) closeKey();
  });
  els.keyEye.addEventListener('click', () => {
    const show = els.apiKey.type === 'password';
    els.apiKey.type = show ? 'text' : 'password';
    els.keyEye.textContent = show ? '🙈' : '👁';
    els.apiKey.focus();
  });

  els.apiSave.addEventListener('click', async () => {
    const key = String(els.apiKey.value || '').trim();
    if (!key) {
      keyMsg('先把 Key 粘进来');
      els.apiKey.focus();
      return;
    }
    keyMsg('保存中…');
    const r = await api.aiSetKey(key);
    if (r && r.ok) {
      els.apiKey.value = '';
      await refreshAi();
      keyMsg('已保存：' + r.masked, true);
      hint('Key 已保存：' + r.masked + '，切到「API 直连」就能聊天了');
      setTimeout(() => {
        closeKey();
        setMode('ai');
      }, 420);
    } else {
      keyMsg('保存失败：' + ((r && r.error) || '未知错误'));
    }
  });

  els.aiClear.addEventListener('click', async () => {
    const r = await api.aiClearKey();
    await refreshAi();
    keyMsg(r && r.had ? 'Key 已清除' : '本来就没保存 Key', true);
  });

  // -------------------------------------------------------- 人设提示词 --
  function promptMsg(text, ok) {
    els.promptMsg.textContent = text || '';
    els.promptMsg.classList.toggle('ok', !!ok);
  }

  async function openPrompt() {
    els.promptOverlay.classList.remove('hidden');
    els.promptOverlay.setAttribute('aria-hidden', 'false');
    promptMsg('读取中…');
    const r = await api.aiPrompt();
    const custom = (r && r.custom) || '';
    // 预填当前生效的提示词：没自定义过就填默认人设，方便直接在上面改
    els.promptText.value = custom || (r && r.default) || '';
    els.promptText.placeholder = (r && r.default) || '';
    promptMsg(custom ? '当前使用自定义提示词' : '当前使用默认人设');
    setTimeout(() => {
      els.promptText.focus();
      els.promptText.setSelectionRange(els.promptText.value.length, els.promptText.value.length);
    }, 60);
  }

  function closePrompt() {
    els.promptOverlay.classList.add('hidden');
    els.promptOverlay.setAttribute('aria-hidden', 'true');
    promptMsg('');
    focusInput();
  }

  els.promptOpen.addEventListener('click', openPrompt);
  els.promptClose.addEventListener('click', closePrompt);
  els.promptOverlay.addEventListener('click', (e) => {
    if (e.target === els.promptOverlay) closePrompt();
  });

  els.promptSave.addEventListener('click', async () => {
    const value = String(els.promptText.value || '').trim();
    promptMsg('保存中…');
    const r = await api.aiPromptSet(value);
    if (r && r.ok) {
      promptMsg(value ? '已保存，下次提问生效' : '已清空，恢复默认人设', true);
      hint(value ? '人设提示词已保存' : '已恢复默认人设');
      // DSH 主会话的人设存在会话记忆里，改了要立刻重写一次，否则要等重建会话
      if (mainSession && api.dshPersona) {
        const p = await api.dshPersona();
        if (p && p.ok && p.changed && els.personaMsg) {
          els.personaMsg.textContent = '已同步到主会话记忆';
          els.personaMsg.classList.add('ok');
        }
      }
      setTimeout(closePrompt, 500);
    } else {
      promptMsg('保存失败：' + ((r && r.error) || '未知错误'));
    }
  });

  els.promptReset.addEventListener('click', async () => {
    els.promptText.value = '';
    const r = await api.aiPromptSet('');
    if (r && r.ok) {
      promptMsg('已恢复默认人设', true);
      hint('已恢复默认人设');
    }
  });

  // ---------------------------------------------------------- 表情库渲染 --
  let currentCat = 'all';

  function renderExpressions() {
    const list = currentCat === 'all' ? EXPRESSIONS : EXPRESSIONS.filter(([, c]) => c === currentCat);
    els.exprGrid.innerHTML = '';
    for (const [name] of list) {
      const btn = document.createElement('button');
      btn.className = 'expr-btn' + (activeExpressions.includes(name) ? ' on' : '');
      btn.textContent = name.replace('~喵~动画', '');
      btn.title = name;
      btn.addEventListener('click', () => toggleExpression(name));
      els.exprGrid.appendChild(btn);
    }
    const on = activeExpressions.filter((n) => EXPRESSIONS.some(([x]) => x === n)).length;
    els.exprCount.textContent = on ? on + ' 个' : '0 个';
  }

  async function toggleExpression(name) {
    const on = !activeExpressions.includes(name);
    const r = await run({ action: 'expression', names: [name], on });
    if (r) {
      activeExpressions = r.active || [];
      renderExpressions();
      renderActiveTags();
      hint((on ? '开启表情：' : '关闭表情：') + name);
    }
  }

  function renderActiveTags() {
    els.activeList.querySelectorAll('.expr-tag').forEach((t) => t.remove());
    const list = activeExpressions.filter((n) => EXPRESSIONS.some(([x]) => x === n));
    els.activeEmpty.style.display = list.length ? 'none' : '';
    for (const name of list) {
      const tag = document.createElement('span');
      tag.className = 'expr-tag';
      const label = document.createElement('span');
      label.textContent = name.replace('~喵~动画', '');
      const x = document.createElement('button');
      x.textContent = '×';
      x.title = '关闭这个表情';
      x.addEventListener('click', () => toggleExpression(name));
      tag.append(label, x);
      els.activeList.appendChild(tag);
    }
  }

  els.catTabs.addEventListener('click', (e) => {
    const t = e.target.closest('.cat-tab');
    if (!t) return;
    currentCat = t.dataset.cat;
    els.catTabs.querySelectorAll('.cat-tab').forEach((x) => x.classList.toggle('active', x === t));
    renderExpressions();
  });

  els.exprClear.addEventListener('click', async () => {
    await run({ action: 'expression', names: [], on: false, clear: true });
    activeExpressions = [];
    renderExpressions();
    renderActiveTags();
    hint('已清除所有表情');
  });

  // -------------------------------------------------------------- 动作列表 --
  function renderMotions() {
    els.motionList.innerHTML = '';
    for (const [id, name] of MOTIONS) {
      const btn = document.createElement('button');
      btn.className = 'chip';
      btn.textContent = name;
      btn.addEventListener('click', async () => {
        await run({ action: 'motion', name: id });
        hint('播放动作：' + name);
      });
      els.motionList.appendChild(btn);
    }
  }

  // ------------------------------------------------------------ 快捷键 --
  const HK_GROUPS = {
    motion: { label: '动作', prefix: 'motion:' },
    expr: { label: '表情', prefix: 'expr:' },
    ui: { label: '面板', prefix: 'ui:' },
  };
  const UI_NAMES = { chat: '切到「对话」', expr: '切到「表情库」', motion: '切到「动作」', settings: '切到「设置」' };

  let hkStatus = null;
  let hkCat = 'motion';
  let capturing = null;

  function hkMsg(text, ok) {
    els.hkMsg.textContent = text || '';
    els.hkMsg.classList.toggle('ok', !!ok);
  }

  function fmtAccel(acc) {
    return String(acc || '')
      .replace(/CommandOrControl/g, 'Ctrl')
      .replace(/\bSuper\b/g, 'Win');
  }

  function hotkeyLabel(id) {
    const idx = id.indexOf(':');
    const kind = id.slice(0, idx);
    const name = id.slice(idx + 1);
    if (kind === 'motion') {
      const m = MOTIONS.find(([x]) => x === name);
      return m ? m[1] : name;
    }
    if (kind === 'expr') return name;
    if (kind === 'ui') return UI_NAMES[name] || name;
    return name;
  }

  const KEY_NAME = {
    ' ': 'Space',
    Escape: 'Esc',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    '+': 'Plus',
    Control: 'Ctrl',
    Alt: 'Alt',
    Shift: 'Shift',
    Meta: 'Super',
    Enter: 'Enter',
    Tab: 'Tab',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Insert: 'Insert',
  };

  function accelFromEvent(e) {
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');
    let key = KEY_NAME[e.key] || (e.key && e.key.length === 1 ? e.key.toUpperCase() : e.key);
    if (!key || ['Ctrl', 'Alt', 'Shift', 'Super'].includes(key)) return null;
    return [...mods, key].join('+');
  }

  function renderHotkeys() {
    const st = hkStatus || { enabled: true, map: {} };
    els.hkState.textContent = st.enabled ? '启用' : '已停用';
    els.hkHint.textContent = st.enabled
      ? 'Ctrl+Alt+1…8 播放动作 · Q/W/D/R 切分页 · Z/X/K/V/B/N 切表情'
      : '快捷键已停用，点「设置快捷键」可以重新启用';
    els.hkToggle.classList.toggle('on', !!st.enabled);
    els.hkToggle.setAttribute('aria-checked', st.enabled ? 'true' : 'false');

    els.hkTabs.querySelectorAll('.hk-tab').forEach((t) => t.classList.toggle('active', t.dataset.hkcat === hkCat));

    const prefix = HK_GROUPS[hkCat].prefix;
    const ids = Object.keys(st.map || {}).filter((k) => k.startsWith(prefix));

    els.hkList.innerHTML = '';
    for (const id of ids) {
      const row = document.createElement('div');
      row.className = 'hk-row';

      const label = document.createElement('span');
      label.className = 'hk-name';
      label.textContent = hotkeyLabel(id);

      const key = document.createElement('button');
      key.className = 'hk-key' + (st.map[id] ? '' : ' empty');
      key.textContent = st.map[id] ? fmtAccel(st.map[id]) : '未设置';
      key.addEventListener('click', () => startCapture(id, key));

      const clr = document.createElement('button');
      clr.className = 'hk-clear';
      clr.textContent = '×';
      clr.title = '清除这个快捷键';
      clr.addEventListener('click', async () => {
        const r = await api.hotkeysBind(id, '');
        if (r) {
          hkStatus = r;
          renderHotkeys();
          hkMsg('已清除：' + hotkeyLabel(id), true);
        }
      });

      row.append(label, key, clr);
      els.hkList.appendChild(row);
    }

    if (!ids.length) {
      const empty = document.createElement('div');
      empty.className = 'hint-inline';
      empty.textContent = '这一类还没有可绑定的项';
      els.hkList.appendChild(empty);
    }

    if (st.failures && st.failures.length) {
      hkMsg('这些组合键被别的程序占用：' + st.failures.map((f) => f.acc).join('、'));
    }
  }

  function startCapture(id, el) {
    if (capturing) capturing.el.classList.remove('capturing');
    capturing = { id, el };
    el.classList.add('capturing');
    el.textContent = '按下组合键…';
    hkMsg('按 Ctrl / Alt / Shift + 任意键，Esc 取消');
  }

  window.addEventListener(
    'keydown',
    async (e) => {
      if (!capturing) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        capturing = null;
        renderHotkeys();
        hkMsg('已取消');
        return;
      }
      const acc = accelFromEvent(e);
      if (!acc) return;
      const id = capturing.id;
      capturing = null;
      const r = await api.hotkeysBind(id, acc);
      if (r) {
        hkStatus = r;
        renderHotkeys();
        if (r.ok === false) hkMsg('保存失败：' + (r.error || '组合键不可用'));
        else hkMsg('已绑定：' + fmtAccel(acc), true);
      }
    },
    true
  );

  els.hkTabs.addEventListener('click', (e) => {
    const t = e.target.closest('.hk-tab');
    if (!t) return;
    hkCat = t.dataset.hkcat;
    renderHotkeys();
  });

  function openHk() {
    els.hkOverlay.classList.remove('hidden');
    els.hkOverlay.setAttribute('aria-hidden', 'false');
    hkMsg('');
    refreshHotkeys();
  }

  function closeHk() {
    capturing = null;
    renderHotkeys();
    els.hkOverlay.classList.add('hidden');
    els.hkOverlay.setAttribute('aria-hidden', 'true');
    hkMsg('');
    focusInput();
  }

  async function refreshHotkeys() {
    const s = await api.hotkeys();
    if (s) hkStatus = s;
    renderHotkeys();
  }

  els.hkOpen.addEventListener('click', openHk);
  els.hkClose.addEventListener('click', closeHk);
  els.hkDone.addEventListener('click', closeHk);
  els.hkOverlay.addEventListener('click', (e) => {
    if (e.target === els.hkOverlay) closeHk();
  });
  els.hkToggle.addEventListener('click', async () => {
    const next = !(hkStatus && hkStatus.enabled);
    const r = await api.hotkeysSet(next);
    if (r) {
      hkStatus = r;
      renderHotkeys();
      hkMsg(next ? '快捷键已启用' : '快捷键已停用', true);
    }
  });
  els.hkReset.addEventListener('click', async () => {
    const r = await api.hotkeysReset();
    if (r) {
      hkStatus = r;
      renderHotkeys();
      hkMsg('已恢复默认快捷键', true);
    }
  });

  els.apiKey.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      els.apiSave.click();
    }
  });

  els.scale.addEventListener('input', () => {
    els.scaleVal.textContent = els.scale.value + '%';
  });
  els.scale.addEventListener('change', () => applyScale(Number(els.scale.value)));

  els.smaller.addEventListener('click', () => applyScale(Number(els.scale.value) - 5));
  els.bigger.addEventListener('click', () => applyScale(Number(els.scale.value) + 5));
  els.scaleReset.addEventListener('click', () => applyScale(100));

  async function say(text) {
    const t = String(text || '').trim();
    if (!t) {
      hint('先输入一句话吧～');
      focusInput();
      return;
    }
    if (mode === 'dsh') {
      hint('正在发送到 DSH…', 0);
      const r = await api.dshSay(t);
      if (r && r.ok) hint('已发送到 DSH 对话：' + t);
      else hint('DSH 发送失败：' + ((r && r.error) || '未找到 DSH 窗口（先打开 DSH 主窗口）'));
      return;
    }
    if (mode === 'ai') {
      hint('正在问 DeepSeek…', 0);
      const r = await api.aiSay(t);
      if (r && r.ok) hint('她：' + r.reply);
      else hint('AI 失败：' + ((r && r.error) || '未知错误'), 4000);
      return;
    }
    const r = await run({ action: 'say', text: t, duration: 8000 });
    if (r) hint('已发送：' + t);
  }

  // 三个模式各绑自己的输入框和发送键
  Object.keys(MODE_EL).forEach((m) => {
    const [input, send] = MODE_EL[m]();
    if (send) send.addEventListener('click', () => say(input.value));
    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          say(input.value);
        }
      });
    }
  });

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      if (chip.dataset.text) return say(chip.dataset.text);
      if (chip.dataset.poke) {
        await run({ action: 'poke' });
        hint('戳了她一下～');
        return;
      }
      if (chip.dataset.cancel) {
        await run({ action: 'stopall' });
        hint('已取消所有动作');
        await refresh();
        return;
      }
      if (chip.dataset.resetall) {
        await run({ action: 'resetall' });
        hint('画面已重置（大小、位置不变）');
        await refresh();
      }
    });
  });

  async function setTray(on) {
    const r = await run({ action: 'traykeys', on });
    if (r) {
      const enabled = r.enabled !== false;
      els.trayState.textContent = enabled ? '开启' : '关闭';
      els.traySwitch.classList.toggle('on', enabled);
      els.traySwitch.setAttribute('aria-checked', enabled ? 'true' : 'false');
      hint(on ? '画纸上的返回 / 编辑 / 擦除 可以点了' : '托盘按键已关闭，点图标不再触发');
    }
  }

  els.traySwitch.addEventListener('click', () => {
    setTray(!els.traySwitch.classList.contains('on'));
  });

  // ------------------------------------------------------------- 情绪反馈 --
  async function renderEmotion() {
    try {
      const r = await api.emotion();
      const on = !r || r.on !== false;
      els.emoState.textContent = on ? '开启' : '关闭';
      els.emoSwitch.classList.toggle('on', on);
      els.emoSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
    } catch {}
  }

  els.emoSwitch.addEventListener('click', async () => {
    const next = !els.emoSwitch.classList.contains('on');
    try {
      const r = await api.emotionSet(next);
      const on = !!(r && r.on);
      els.emoState.textContent = on ? '开启' : '关闭';
      els.emoSwitch.classList.toggle('on', on);
      els.emoSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
      hint(on ? '她会在回复时跟着内容换表情了' : '情绪反馈已关闭');
    } catch (e) {
      hint('设置失败：' + e.message);
    }
  });

  // ------------------------------------------------------ 置顶 / 穿透 / 透明度 --
  function renderLayer(s) {
    const onTop = !s || s.layer !== 'normal';
    const ct = !!(s && s.clickThrough);
    if (els.layerSwitch) {
      els.layerSwitch.classList.toggle('on', onTop);
      els.layerSwitch.setAttribute('aria-checked', onTop ? 'true' : 'false');
    }
    if (els.ctSwitch) {
      els.ctSwitch.classList.toggle('on', ct);
      els.ctSwitch.setAttribute('aria-checked', ct ? 'true' : 'false');
    }
    const pk = !s || s.peekOn !== false;
    if (els.peekSwitch) {
      els.peekSwitch.classList.toggle('on', pk);
      els.peekSwitch.setAttribute('aria-checked', pk ? 'true' : 'false');
    }
    const op = s && s.opacity != null ? Math.round(s.opacity * 100) : 100;
    if (els.opacity) els.opacity.value = String(op);
    if (els.opacityVal) els.opacityVal.textContent = op + '%';
  }

  // ------------------------------------------------------- DSH 直连插件 --
  let plMode = 'copy';

  function plMsg(text, ok) {
    if (!els.plMsg) return;
    els.plMsg.textContent = text || '';
    els.plMsg.classList.toggle('ok', !!ok);
  }

  function renderPlMode() {
    if (els.plCopy) els.plCopy.classList.toggle('on', plMode === 'copy');
    if (els.plLink) els.plLink.classList.toggle('on', plMode === 'link');
    if (els.plModeHint) {
      els.plModeHint.textContent =
        plMode === 'copy'
          ? '复制：把插件拷进 DSH，稳定独立，卸载桌宠不影响。'
          : '链接：DSH 直接读桌宠目录里的插件，改源码即时生效，但别删桌宠目录。';
    }
  }

  async function refreshPlugin() {
    if (!api.pluginStatus) return;
    let s = null;
    try {
      s = await api.pluginStatus();
    } catch (e) {
      plMsg('读取插件状态失败：' + (e && e.message ? e.message : e), false);
      return;
    }
    if (!s || s.ok === false) {
      plMsg((s && s.error) || '读取插件状态失败', false);
      return;
    }
    const list = s.profiles || [];
    const installed = list.filter((p) => p.installed && p.listed);
    const memOn = list.filter((p) => p.memoryInstalled && p.memoryListed);
    if (els.plState) {
      if (!s.srcExists) els.plState.textContent = '缺少插件源';
      else if (!list.length) els.plState.textContent = '没找到 DSH';
      else if (installed.length && memOn.length) els.plState.textContent = installed[0].mode === 'link' ? '已安装 · 链接' : '已安装 · 复制';
      else if (installed.length) els.plState.textContent = '已装 · 缺记忆插件';
      else els.plState.textContent = '未安装';
    }
    if (els.plHint) {
      if (installed.length && memOn.length) {
        els.plHint.textContent = '两个插件都已装进 ' + installed.map((p) => p.name).join('、') + '，改完重启 DSH 生效。';
      } else if (installed.length) {
        els.plHint.textContent = '直连插件在，但会话记忆插件没装 —— 人设词不会每轮带上，重装一次即可。';
      } else {
        els.plHint.textContent = '装上插件后，画纸「编辑」键才能在 DSH 里开新会话。';
      }
    }
    // 已装成哪种方式，就把选择器同步过去，免得用户以为要重装
    if (installed.length) plMode = installed[0].mode === 'link' ? 'link' : 'copy';
    renderPlMode();
  }

  if (els.plCopy) {
    els.plCopy.addEventListener('click', () => {
      plMode = 'copy';
      renderPlMode();
    });
  }
  if (els.plLink) {
    els.plLink.addEventListener('click', () => {
      plMode = 'link';
      renderPlMode();
    });
  }
  if (els.plInstall) {
    els.plInstall.addEventListener('click', async () => {
      if (!api.pluginInstall) return;
      els.plInstall.disabled = true;
      plMsg('正在安装…', false);
      try {
        const r = await api.pluginInstall(plMode, 'desktop');
        if (r && r.ok) {
          const names = (r.installed || []).join('、') || '插件';
          plMsg('已装到 ' + r.profile + '（' + (r.mode === 'link' ? '链接' : '复制') + '）：' + names + '，重启 DSH 后生效', true);
          await refreshPlugin();
          refreshWorkspaces();
        } else {
          plMsg('安装失败：' + ((r && r.error) || '未知错误'), false);
        }
      } catch (e) {
        plMsg('安装失败：' + (e && e.message ? e.message : e), false);
      } finally {
        els.plInstall.disabled = false;
      }
    });
  }
  renderPlMode();

  if (els.plUninstall) {
    els.plUninstall.addEventListener('click', async () => {
      if (!api.pluginUninstall) return;
      els.plUninstall.disabled = true;
      plMsg('正在卸载…', false);
      try {
        const r = await api.pluginUninstall('desktop');
        if (r && r.ok) {
          plMsg('已从 ' + r.profile + ' 卸载，重启 DSH 后生效', true);
          await refreshPlugin();
        } else {
          plMsg('卸载失败：' + ((r && r.error) || '未知错误'), false);
        }
      } catch (e) {
        plMsg('卸载失败：' + (e && e.message ? e.message : e), false);
      } finally {
        els.plUninstall.disabled = false;
      }
    });
  }

  // ------------------------------------------------- 会话列表：选 / 开新的 --
  // 托盘「编辑」键只管输入文字，选会话与开新会话都放在这里。
  let wsBusy = false;
  let dshSessions = [];
  let dshActive = '';
  let dshWorkspace = '';

  function wsHint(text, ok) {
    if (!els.wsHint) return;
    els.wsHint.textContent = text || '';
    els.wsHint.classList.toggle('ok', !!ok);
  }

  function wsRow(text, kind) {
    const div = document.createElement('div');
    div.className = 'ws-row ' + (kind || 'empty');
    div.textContent = text;
    return div;
  }

  function renderSessions(list) {
    if (!els.wsList) return;
    els.wsList.textContent = '';
    if (!Array.isArray(list) || list.length === 0) {
      els.wsList.appendChild(wsRow('还没有会话，点下面「开新会话」。'));
      return;
    }
    for (const s of list.slice(0, 12)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-row' + (s.sessionId === dshActive ? ' on' : '');

      const name = document.createElement('span');
      name.className = 'ws-name';
      const tail = s.cwd ? String(s.cwd).split(/[\\/]/).filter(Boolean).pop() : '';
      name.textContent = (s.running ? '● ' : '') + (s.title || tail || s.sessionId.slice(0, 8));
      if (s.title && tail) btn.title = tail + ' · ' + s.sessionId;

      const p = document.createElement('span');
      p.className = 'ws-path';
      p.textContent = s.updatedAt ? new Date(s.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '';

      btn.append(name, p);
      btn.addEventListener('click', async () => {
        dshActive = s.sessionId;
        if (api.dshSelect) await api.dshSelect(s.sessionId, dshWorkspace);
        renderSessions(dshSessions);
        wsHint('已选会话：' + name.textContent, true);
      });
      els.wsList.appendChild(btn);
    }
  }

  async function refreshWorkspaces() {
    if (!els.wsList || !api.dshState) return;
    els.wsList.textContent = '';
    els.wsList.appendChild(wsRow('正在问 DSH 要会话…'));
    wsHint('选一个会话，托盘里说的话就发进它。');
    try {
      const r = await api.dshState();
      if (r && r.connected) {
        dshSessions = r.sessions || [];
        dshActive = r.activeSession || '';
        dshWorkspace = r.activeWorkspace || '';
        mainSession = r.mainSession || '';
        renderSessions(dshSessions);
        renderMain();
        // 只在「DSH 里装的版本」与「随包发的版本」不一致时提示；
        // 之前写死 '2.0.0'，插件升到 2.1.0 后每次刷新都会误报。
        if (r.expectVersion && r.version && r.version !== r.expectVersion) {
          wsHint('DSH 里的插件是 v' + r.version + '，随包的是 v' + r.expectVersion + '，重启 DSH 后才会变新版。');
        }
      } else {
        els.wsList.textContent = '';
        els.wsList.appendChild(wsRow((r && r.error) || '连不上 DSH', 'error'));
        wsHint('DSH 没在运行，或插件没启用');
      }
    } catch (e) {
      els.wsList.textContent = '';
      els.wsList.appendChild(wsRow(String((e && e.message) || e), 'error'));
      wsHint('连接失败');
    }
  }

  if (els.wsRefresh) {
    els.wsRefresh.addEventListener('click', () => refreshWorkspaces());
  }

  if (els.guiOpen) {
    els.guiOpen.addEventListener('click', async () => {
      const r = await api.guiOpen();
      wsHint(r && r.ok ? '正在启动 DSH 界面…' : (r && r.error) || '启动失败', !!(r && r.ok));
    });
  }

  if (els.sessNew) {
    els.sessNew.addEventListener('click', async () => {
      if (wsBusy || !api.wsOpen) return;
      let ws = dshWorkspace;
      if (!ws && api.wsList) {
        const l = await api.wsList();
        const hit = (l && l.workspaces || []).find((x) => x.title === 'default-workspace') || (l && l.workspaces || [])[0];
        if (hit) ws = hit.id;
      }
      if (!ws) {
        wsHint('DSH 里还没有工作区');
        return;
      }
      wsBusy = true;
      els.sessNew.disabled = true;
      wsHint('正在开新会话…');
      try {
        const r = await api.wsOpen(ws);
        if (r && r.ok) {
          dshActive = r.sessionId || '';
          dshWorkspace = ws;
          await refreshWorkspaces();
          wsHint('已开新会话', true);
        } else {
          wsHint('开新会话失败：' + ((r && r.error) || '未知错误'));
        }
      } catch (e) {
        wsHint('出错了：' + (e && e.message ? e.message : e));
      } finally {
        wsBusy = false;
        els.sessNew.disabled = false;
      }
    });
  }

  // ------------------------------------------------- 主会话：钉住一段对话 --
  // 托盘说的话默认进「主会话」；没钉就退回上次选的那个。
  let mainSession = '';

  function mainMsg(text, ok) {
    if (!els.mainHint) return;
    els.mainHint.textContent = text || '';
    els.mainHint.classList.toggle('ok', !!ok);
  }

  function renderMain() {
    if (!els.mainHint) return;
    if (!mainSession) {
      mainMsg('还没设主会话，托盘说的话会进当前选中的那个。');
      return;
    }
    const hit = dshSessions.find((s) => s.sessionId === mainSession);
    const tail = hit && hit.cwd ? String(hit.cwd).split(/[\\/]/).filter(Boolean).pop() : '';
    const name = (hit && (hit.title || tail)) || mainSession.slice(0, 8);
    mainMsg('主会话：' + name, true);
  }

  if (els.sessMain) {
    els.sessMain.addEventListener('click', async () => {
      if (!api.dshMainSet) return;
      const id = dshActive || (dshSessions[0] && dshSessions[0].sessionId) || '';
      if (!id) {
        mainMsg('先在上面选一个会话');
        return;
      }
      els.sessMain.disabled = true;
      try {
        const r = await api.dshMainSet(id, dshWorkspace);
        if (r && r.ok) {
          mainSession = r.sessionId;
          renderMain();
          const p = r.persona;
          const pTxt = p && p.ok ? (p.changed ? '，人设已写入' : '，人设已是最新') : '（人设写入失败：' + ((p && p.error) || '未知') + '）';
          mainMsg('主会话已钉住' + pTxt, !!(p && p.ok));
        } else {
          mainMsg('设置失败：' + ((r && r.error) || '未知错误'));
        }
      } finally {
        els.sessMain.disabled = false;
      }
    });
  }

  if (els.sessMainClear) {
    els.sessMainClear.addEventListener('click', async () => {
      if (!api.dshMainClear) return;
      const r = await api.dshMainClear();
      if (r && r.ok) {
        mainSession = '';
        renderMain();
      }
    });
  }

  function personaMsg(text, ok) {
    if (!els.personaMsg) return;
    els.personaMsg.textContent = text || '';
    els.personaMsg.classList.toggle('ok', !!ok);
  }

  if (els.personaOpen) els.personaOpen.addEventListener('click', openPrompt);
  if (els.personaWrite) {
    els.personaWrite.addEventListener('click', async () => {
      if (!api.dshPersona) return;
      els.personaWrite.disabled = true;
      personaMsg('正在写入…');
      try {
        const r = await api.dshPersona();
        if (r && r.ok) personaMsg(r.changed ? '已写进主会话记忆' : '人设没变，已是最新', true);
        else personaMsg('写入失败：' + ((r && r.error) || '未知错误'));
      } catch (e) {
        personaMsg('写入失败：' + (e && e.message ? e.message : e));
      } finally {
        els.personaWrite.disabled = false;
      }
    });
  }

  async function setLayer(on) {
    const r = await run({ action: 'layer', mode: on ? 'top' : 'normal' });
    if (!r) return;
    renderLayer({
      layer: r.layer,
      clickThrough: r.clickThrough,
      opacity: els.opacity ? Number(els.opacity.value) / 100 : 1,
      peekOn: els.peekSwitch ? els.peekSwitch.classList.contains('on') : true,
    });
    hint(on ? '已置顶，她永远在最前面' : '已取消置顶，她像普通窗口一样会被盖住');
  }

  async function setClickThrough(on) {
    const r = await run({ action: 'clickthrough', on });
    if (!r) return;
    if (els.ctSwitch) {
      els.ctSwitch.classList.toggle('on', r.clickThrough);
      els.ctSwitch.setAttribute('aria-checked', r.clickThrough ? 'true' : 'false');
    }
    hint(
      r.clickThrough
        ? '已开启鼠标穿透：点击会落到下面的窗口。想点她，先在这里关掉'
        : '已关闭鼠标穿透，她又能被点了',
    );
  }

  if (els.layerSwitch) {
    els.layerSwitch.addEventListener('click', () => setLayer(!els.layerSwitch.classList.contains('on')));
  }
  if (els.ctSwitch) {
    els.ctSwitch.addEventListener('click', () => setClickThrough(!els.ctSwitch.classList.contains('on')));
  }
  if (els.peekSwitch) {
    els.peekSwitch.addEventListener('click', async () => {
      const next = !els.peekSwitch.classList.contains('on');
      try {
        const r = await run({ action: 'peek', on: next });
        const on = !!(r && r.peekOn);
        els.peekSwitch.classList.toggle('on', on);
        els.peekSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
        hint(on ? '拖到屏幕左右边缘，她就会自己躲进去' : '已关闭边缘半隐藏');
      } catch (e) {
        hint('设置失败：' + e.message);
      }
    });
  }

  if (els.opacity) {
    els.opacity.addEventListener('input', () => {
      const v = Number(els.opacity.value) / 100;
      if (els.opacityVal) els.opacityVal.textContent = Math.round(v * 100) + '%';
      run({ action: 'opacity', value: v });
    });
  }
  if (els.opacityReset) {
    els.opacityReset.addEventListener('click', async () => {
      await run({ action: 'opacity', value: 1 });
      if (els.opacity) els.opacity.value = '100';
      if (els.opacityVal) els.opacityVal.textContent = '100%';
      hint('已恢复不透明');
    });
  }

  // ------------------------------------------------------------- 作息开关 --
  function renderSchedule(s) {
    if (!s) return;
    const put = (el, on) => {
      if (!el) return;
      el.classList.toggle('on', !!on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    };
    put(els.schSwitch, s.on);
    put(els.chimeSwitch, s.chime);
    put(els.sitSwitch, s.sit);
    put(els.idleSwitch, s.idle);
    if (els.schHint) {
      const band = {
        5: '清晨：犯困，还没醒透',
        7: '早上：提醒你好好吃饭',
        11: '中午：到饭点了',
        13: '午后：打盹中',
        15: '下午：下午茶时间',
        17: '傍晚：快下班了',
        19: '晚上：精神最好',
        22: '深夜：催你睡觉',
        0: '凌晨：劝你早点睡',
      };
      els.schHint.textContent = s.on
        ? band[s.band] || '她按时间换状态'
        : '作息已关闭，她只在你叫她时才有反应';
    }
  }

  async function setSchedule(patch, tip) {
    const r = await api.scheduleSet(patch);
    if (!r) return;
    renderSchedule(r);
    if (tip) hint(tip);
  }

  if (els.autoSwitch) {
    els.autoSwitch.addEventListener('click', async () => {
      const want = !els.autoSwitch.classList.contains('on');
      const r = await api.autolaunchSet(want);
      const on = !!(r && r.on);
      els.autoSwitch.classList.toggle('on', on);
      els.autoSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
      if (els.autoHint) els.autoHint.textContent = on ? '开机后自动出现在右下角' : '已关闭开机自启';
      hint(on ? '已设置开机自启' : '已取消开机自启');
    });
  }

  if (els.schSwitch) {
    els.schSwitch.addEventListener('click', () =>
      setSchedule({ on: !els.schSwitch.classList.contains('on') }, els.schSwitch.classList.contains('on') ? '已关闭作息' : '已开启作息'),
    );
  }
  if (els.chimeSwitch) {
    els.chimeSwitch.addEventListener('click', () =>
      setSchedule({ chime: !els.chimeSwitch.classList.contains('on') }, '整点报时已切换'),
    );
  }
  if (els.sitSwitch) {
    els.sitSwitch.addEventListener('click', () =>
      setSchedule({ sit: !els.sitSwitch.classList.contains('on') }, '久坐提醒已切换'),
    );
  }
  if (els.idleSwitch) {
    els.idleSwitch.addEventListener('click', () =>
      setSchedule({ idle: !els.idleSwitch.classList.contains('on') }, '随机小动作已切换'),
    );
  }

  els.hide.addEventListener('click', async () => {
    await run({ action: 'hide' });
    hint('桌宠已隐藏，按 Ctrl+Alt+P 唤醒');
  });

  els.quit.addEventListener('click', async () => {
    if (!window.confirm('确定要退出 DS 鲸鱼娘桌宠吗？')) return;
    await run({ action: 'quit' });
    api.closePanel();
  });

  // ---- 更新 ----
  const updHint = document.getElementById('updHint');
  const updState = document.getElementById('updState');
  const updBar = document.getElementById('updBar');
  const updFill = document.getElementById('updBarFill');
  const updNotes = document.getElementById('updNotes');
  const updCheck = document.getElementById('updCheck');
  const updApply = document.getElementById('updApply');

  function updText(msg, kind) {
    updHint.textContent = msg;
    updHint.className = 'hint-inline' + (kind ? ' ' + kind : '');
  }

  // 更新说明单独一块显示，正文可以多行
  function updShowNotes(text) {
    const t = String(text || '').trim();
    if (!t) {
      updNotes.classList.add('hidden');
      updNotes.textContent = '';
      return;
    }
    updNotes.textContent = t;
    updNotes.classList.remove('hidden');
  }

  function renderUpdate(s) {
    if (!s) return;
    updState.textContent = 'v' + (s.current || '');
    if (s.packaged === false) {
      updText('开发模式，不检查更新');
      updShowNotes('');
      updCheck.disabled = true;
      return;
    }
    const p = s.progress;
    if (s.phase === 'downloading' && p) {
      updBar.classList.remove('hidden');
      updFill.style.width = (p.pct == null ? 0 : p.pct) + '%';
      const mb = (n) => (n / 1048576).toFixed(1);
      updText('正在下载 ' + (p.pct == null ? mb(p.got) + ' MB' : p.pct + '%  (' + mb(p.got) + ' / ' + mb(p.total) + ' MB)'));
      updCheck.disabled = true;
      updApply.classList.add('hidden');
      return;
    }
    updBar.classList.add('hidden');
    updCheck.disabled = false;
    if (s.phase === 'checking') {
      updText('正在检查…');
      updShowNotes('');
      return;
    }
    if (s.phase === 'verifying') {
      updText('正在校验安装包…');
      updApply.classList.add('hidden');
      return;
    }
    if (s.phase === 'latest') {
      updText('已是最新版本', 'ok');
      updShowNotes('');
      updApply.classList.add('hidden');
      return;
    }
    if (s.phase === 'available') {
      updText('发现新版本 v' + s.latest, 'ok');
      updShowNotes(s.notes);
      updApply.classList.remove('hidden');
      updApply.textContent = '更新到 v' + s.latest;
      return;
    }
    if (s.phase === 'ready') {
      updText('更新包已就绪，重启后生效', 'ok');
      updShowNotes(s.notes);
      updApply.classList.remove('hidden');
      updApply.textContent = '立即重启更新';
      return;
    }
    if (s.phase === 'error') {
      updText('检查失败：' + s.error, 'err');
      return;
    }
    updText('检查新版本');
  }

  updCheck.addEventListener('click', async () => {
    updCheck.disabled = true;
    updText('正在检查…');
    const r = await api.updateCheck();
    updCheck.disabled = false;
    if (!r || !r.ok) return updText('检查失败：' + ((r && r.error) || '网络不通'), 'err');
    renderUpdate(await api.updateStatus());
  });

  updApply.addEventListener('click', async () => {
    const st = await api.updateStatus();
    if (st && st.phase === 'ready') {
      updText('正在重启…');
      await api.updateApply();
      return;
    }
    updApply.disabled = true;
    updText('正在下载更新包…');
    const r = await api.updatePrepare();
    updApply.disabled = false;
    if (!r || !r.ok) return updText('更新失败：' + ((r && r.error) || '未知错误'), 'err');
    updText('更新包已就绪，点「立即重启更新」生效', 'ok');
    updApply.classList.remove('hidden');
    updApply.textContent = '立即重启更新';
  });

  api.onUpdate(renderUpdate);
  api.updateStatus().then(renderUpdate);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (els.promptOverlay && !els.promptOverlay.classList.contains('hidden')) {
      closePrompt();
      return;
    }
    if (els.keyOverlay && !els.keyOverlay.classList.contains('hidden')) {
      closeKey();
      return;
    }
    if (els.hkOverlay && !els.hkOverlay.classList.contains('hidden')) {
      closeHk();
      return;
    }
    api.closePanel();
  });

  renderMotions();
  renderExpressions();
  refresh().then(() => fitHeight());
  refreshHotkeys();
  api.version().then((v) => {
    VERSION = v || '';
    if (VERSION) els.hint.textContent = 'v' + VERSION + ' · 拖动标题栏可移动面板 · Ctrl + Alt + O';
  });
  refreshAi().then(() => {
    if (initialMode) setMode(initialMode, false);
    setTimeout(() => {
      if (document.activeElement !== els.apiKey) focusInput();
    }, 300);
  });
  refreshPlugin();

  // 轻量轮询：外部（快捷键、AI、API）改了表情/大小后，面板能跟上
  let lastSig = '';
  setInterval(async () => {
    if (document.hidden) return;
    if (els.keyOverlay && !els.keyOverlay.classList.contains('hidden')) return;
    if (els.promptOverlay && !els.promptOverlay.classList.contains('hidden')) return;
    if (els.hkOverlay && !els.hkOverlay.classList.contains('hidden')) return;
    let s;
    try {
      s = await api.status();
    } catch {
      return;
    }
    if (!s || !s.window) return;
    const sig = [
      (s.activeExpressions || []).join('|'),
      s.window.width,
      s.trayKeys === false ? '0' : '1',
      s.layer || 'top',
      s.clickThrough ? '1' : '0',
      s.opacity == null ? '1' : s.opacity,
      s.peekOn === false ? '0' : '1',
    ].join('#');
    if (sig === lastSig) return;
    lastSig = sig;
    activeExpressions = (s.activeExpressions || []).slice();
    const percent = Math.max(50, Math.min(180, Math.round((s.window.width / BASE_WIDTH) * 100 / 5) * 5));
    els.scale.value = String(percent);
    els.scaleVal.textContent = percent + '%';
    const trayOn = s.trayKeys !== false;
    els.trayState.textContent = trayOn ? '开启' : '关闭';
    if (els.traySwitch) {
      els.traySwitch.classList.toggle('on', trayOn);
      els.traySwitch.setAttribute('aria-checked', trayOn ? 'true' : 'false');
    }
    renderExpressions();
    renderActiveTags();
    renderLayer(s);
  }, 1500);
})();
