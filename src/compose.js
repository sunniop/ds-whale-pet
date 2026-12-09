'use strict';

// 托盘「编辑」键的输入面板：一个圆形键轮换三种模式，输入框永远只有一条。
(() => {
  const api = window.compose;
  const $ = (id) => document.getElementById(id);

  const els = {
    box: $('box'),
    mode: $('mode'),
    modeIcon: $('modeIcon'),
    text: $('text'),
    send: $('send'),
    close: $('close'),
    sub: $('sub'),
    sessName: $('sessName'),
    sessList: $('sessList'),
    sessRefresh: $('sessRefresh'),
    sessNew: $('sessNew'),
    hint: $('hint'),
  };

  const MODES = [
    { id: 'pet', icon: '💬', label: '桌宠气泡', ph: '让她说出来…' },
    { id: 'dsh', icon: '🐋', label: 'DSH', ph: '发给 DSH…' },
    { id: 'ai', icon: '✨', label: 'API', ph: '问 DeepSeek…' },
  ];

  let mode = 'pet';
  let busy = false;
  let hintTimer = null;
  let dsh = { connected: false, sessions: [], activeSession: '', activeWorkspace: '' };

  function baseHint() {
    const m = MODES.find((x) => x.id === mode);
    return m ? m.label + ' · Enter 发送 · Esc 关闭' : 'Enter 发送 · Esc 关闭';
  }

  function hint(msg, ms = 3000, kind = '') {
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    els.hint.textContent = msg;
    els.hint.className = 'hint' + (kind ? ' ' + kind : '');
    if (ms > 0) {
      hintTimer = setTimeout(() => {
        els.hint.textContent = baseHint();
        els.hint.className = 'hint';
      }, ms);
    }
  }

  function fit() {
    const h = Math.ceil(els.box.getBoundingClientRect().height);
    if (api.fit) api.fit(h);
  }

  function renderMode() {
    const m = MODES.find((x) => x.id === mode) || MODES[0];
    els.mode.dataset.mode = m.id;
    els.modeIcon.textContent = m.icon;
    els.mode.title = m.label + ' · 点击切换';
    els.text.placeholder = m.ph;
    els.sub.classList.toggle('show', m.id === 'dsh');
    els.hint.textContent = baseHint();
    els.hint.className = 'hint';
    requestAnimationFrame(fit);
  }

  function setMode(next, focus = true) {
    mode = MODES.some((x) => x.id === next) ? next : 'pet';
    renderMode();
    if (mode === 'dsh') refreshSessions();
    if (focus) {
      els.text.focus();
      els.text.select();
    }
  }

  function cycleMode() {
    const i = MODES.findIndex((x) => x.id === mode);
    setMode(MODES[(i + 1) % MODES.length].id);
  }

  // ------------------------------------------------------------- 会话列表 --
  function sessionRow(s) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sess-row' + (s.sessionId === dsh.activeSession ? ' on' : '');
    btn.title = s.cwd || s.sessionId;

    const dot = document.createElement('span');
    dot.className = s.running ? 'dot-live' : 'dot-idle';

    const text = document.createElement('span');
    text.className = 'sess-text';
    const tail = s.cwd ? String(s.cwd).split(/[\\/]/).filter(Boolean).pop() : '';
    const when = s.updatedAt ? new Date(s.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '';
    const label = s.title || tail || s.sessionId.slice(0, 8);
    text.textContent = (s.running ? '运行中 · ' : '') + label + (when ? ' · ' + when : '');
    if (s.title && tail) btn.title = tail + ' · ' + s.sessionId;

    btn.append(dot, text);
    btn.addEventListener('click', () => {
      dsh.activeSession = s.sessionId;
      api.select(s.sessionId, dsh.activeWorkspace || '');
      renderSessions();
      els.sessName.textContent = text.textContent;
      hint('已选会话：' + text.textContent, 2500, 'ok');
    });
    return btn;
  }

  function renderSessions() {
    els.sessList.textContent = '';
    const list = Array.isArray(dsh.sessions) ? dsh.sessions : [];
    if (!dsh.connected) {
      const d = document.createElement('div');
      d.className = 'sess-row empty';
      d.textContent = '连不上 DSH';
      els.sessList.appendChild(d);
      return;
    }
    if (list.length === 0) {
      const d = document.createElement('div');
      d.className = 'sess-row empty';
      d.textContent = '还没有会话，点下面新建一个';
      els.sessList.appendChild(d);
      return;
    }
    for (const s of list.slice(0, 8)) els.sessList.appendChild(sessionRow(s));

    const hit = list.find((s) => s.sessionId === dsh.activeSession);
    if (hit) {
      const tail = hit.cwd ? String(hit.cwd).split(/[\\/]/).filter(Boolean).pop() : '';
      els.sessName.textContent = hit.title || tail || hit.sessionId.slice(0, 8);
    } else {
      els.sessName.textContent = list.length + ' 个会话 · 未选择';
    }
  }

  async function refreshSessions() {
    if (!api.dshState) return;
    els.sessName.textContent = '正在连接…';
    try {
      const r = await api.dshState();
      dsh = {
        connected: !!(r && r.ok && r.connected),
        sessions: (r && r.sessions) || [],
        activeSession: (r && r.activeSession) || '',
        activeWorkspace: (r && r.activeWorkspace) || '',
      };
      renderSessions();
      if (!dsh.connected) hint('DSH 没在运行，或 dsh-pet-link 插件没装', 4000, 'err');
      requestAnimationFrame(fit);
    } catch (e) {
      els.sessName.textContent = '连接失败';
      hint('连接失败：' + ((e && e.message) || e), 4000, 'err');
    }
  }

  async function newSession() {
    if (busy) return;
    busy = true;
    els.sessNew.disabled = true;
    hint('正在开新会话…', 0);
    try {
      const r = await api.wsOpen(dsh.activeWorkspace || '');
      if (r && r.ok) {
        dsh.activeSession = r.sessionId || '';
        dsh.activeWorkspace = r.workspaceId || dsh.activeWorkspace;
        await refreshSessions();
        hint('已开新会话', 2500, 'ok');
      } else {
        hint('开新会话失败：' + ((r && r.error) || '未知错误'), 4500, 'err');
      }
    } catch (e) {
      hint('出错了：' + ((e && e.message) || e), 4500, 'err');
    } finally {
      busy = false;
      els.sessNew.disabled = false;
      els.text.focus();
    }
  }

  // ----------------------------------------------------------------- 发送 --
  async function say(raw) {
    const t = String(raw || '').trim();
    if (!t) {
      hint('先输入一句话吧～', 2000, 'err');
      els.text.focus();
      return;
    }
    if (busy) return;

    busy = true;
    els.send.disabled = true;
    try {
      if (mode === 'dsh') {
        hint('正在发给 DSH…', 0);
        const r = await api.dshSay(t, { sessionId: dsh.activeSession || '' });
        if (r && r.ok) {
          els.text.value = '';
          dsh.activeSession = r.sessionId || dsh.activeSession;
          hint(r.created ? '已开新会话并发送' : '已发送', 3000, 'ok');
          if (r.created) refreshSessions();
        } else {
          hint('发送失败：' + ((r && r.error) || 'DSH 没响应'), 4500, 'err');
        }
        return;
      }

      if (mode === 'ai') {
        hint('正在问 DeepSeek…', 0);
        const r = await api.aiSay(t);
        if (r && r.ok) {
          els.text.value = '';
          hint('她：' + r.reply, 8000, 'ok');
        } else {
          hint('AI 失败：' + ((r && r.error) || '未知错误'), 4500, 'err');
        }
        return;
      }

      const r = await api.run({ action: 'say', text: t, duration: 8000 });
      if (r && r.ok) {
        els.text.value = '';
        hint('已发送：' + t, 2500, 'ok');
      } else {
        hint('发送失败：' + ((r && r.error) || '桌宠未就绪'), 4000, 'err');
      }
    } catch (e) {
      hint('出错了：' + ((e && e.message) || e), 4000, 'err');
    } finally {
      busy = false;
      els.send.disabled = false;
      els.text.focus();
    }
  }

  // ----------------------------------------------------------------- 事件 --
  els.mode.addEventListener('click', cycleMode);
  els.send.addEventListener('click', () => say(els.text.value));
  els.close.addEventListener('click', () => api.close());
  els.sessRefresh.addEventListener('click', () => refreshSessions());
  els.sessNew.addEventListener('click', () => newSession());

  els.text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      say(els.text.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      api.close();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      cycleMode();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') api.close();
  });

  if (api.onMode) api.onMode((m) => setMode(m));

  const q = new URLSearchParams(location.search);
  setMode(q.get('mode') || 'pet', false);

  window.addEventListener('resize', () => requestAnimationFrame(fit));
  window.addEventListener('DOMContentLoaded', () => els.text.focus());
  setTimeout(() => {
    els.text.focus();
    fit();
  }, 30);
})();
