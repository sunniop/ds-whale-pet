'use strict';

/* global PIXI, Live2DCubismCore */

(() => {
  const MODEL_DIR = '../assets/model/';
  const els = {
    stage: document.getElementById('stage'),
    bubble: document.getElementById('bubble'),
    bubbleText: document.getElementById('bubble-text'),
    bubbleChoices: document.getElementById('bubble-choices'),
    bubbleTail: document.getElementById('bubble-tail'),
    bubbleProgress: document.getElementById('bubble-progress'),
    bubbleProgressText: document.getElementById('bubble-progress-text'),
    status: document.getElementById('status'),
    zoomHud: document.getElementById('zoom-hud'),
    trayKeys: document.getElementById('tray-keys'),
  };

  const dbg = {
    log(...args) {
      const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
      try {
        window.pet.log(line);
      } catch {}
      console.log(line);
    },
  };

  const S = {
    app: null,
    model: null,
    manifest: null,
    exprCache: new Map(),
    active: new Map(), // name -> {def, weight, target, fadeIn, fadeOut}
    bubble: { visible: false, text: '', timer: null, typeTimer: null },
    progress: { on: false, timer: null, idx: 0 },
    look: null, // {x, y, until}
    cursor: { x: 0, y: 0 },
    follow: { x: 0, y: 0 },
    dragging: false,
    dragMoved: false,
    downAt: null,
    lastPokeAt: 0,
    over: false,
    trayKeysOn: true,
    clickThrough: false,
    params: {},
    paramIdx: {},
    bounds: null,
    ready: false,
    fps: 0,
    frames: 0,
    accMs: 0,
    debugParams: new Map(),
  };

  // ------------------------------------------------------------- tray keys --
  // 画纸上的三个图标（返回 / 编辑 / 擦除）本身只是贴图，这里按模型自身坐标
  // 盖上三块透明热区，让它们真的能点。lx / ly 是模型内部坐标（4068×4068 画布）。
  const TRAY_KEYS = [
    { id: 'back', lx: 1436.6, ly: 3112.2, w: 360, h: 330, name: '返回', hint: '返回 · 退出桌宠' },
    { id: 'edit', lx: 1840.1, ly: 3105.2, w: 360, h: 330, name: '编辑', hint: '编辑 · 打开输入框写对话' },
    { id: 'erase', lx: 2260.1, ly: 3132.1, w: 360, h: 330, name: '擦除', hint: '擦除 · 重置动作' },
  ];

  function buildTrayKeys() {
    if (!els.trayKeys) return;
    els.trayKeys.innerHTML = '';
    for (const k of TRAY_KEYS) {
      const el = document.createElement('div');
      el.className = 'tray-key';
      el.dataset.key = k.id;
      el.title = k.hint;
      els.trayKeys.appendChild(el);
      k.el = el;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        triggerTrayKey(k);
      });
    }
  }

  function positionTrayKeys() {
    const model = S.model;
    if (!model) return;
    const im = model.internalModel;
    const ow = im.originalWidth || 2048;
    const oh = im.originalHeight || 2048;
    const sx = model.scale.x;
    const sy = model.scale.y;
    for (const k of TRAY_KEYS) {
      if (!k.el) continue;
      const cx = (k.lx - ow / 2) * sx + model.x;
      const cy = (k.ly - oh) * sy + model.y;
      const w = Math.max(24, k.w * sx);
      const h = Math.max(22, k.h * sy);
      k.el.style.width = w + 'px';
      k.el.style.height = h + 'px';
      k.el.style.left = cx + 'px';
      k.el.style.top = cy + 'px';
      k.rect = { x: cx - w / 2, y: cy - h / 2, w, h };
    }
  }

  function trayKeyAt(x, y) {
    if (!S.trayKeysOn) return null;
    if (S.clickThrough) return null; // 穿透时鼠标根本到不了这儿，热区也不必响应
    if (overBubble(x, y)) return null;
    for (const k of TRAY_KEYS) {
      const r = k.rect;
      if (!r) continue;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return k;
    }
    return null;
  }

  function updateTrayHover(x, y) {
    if (S.clickThrough) {
      for (const k of TRAY_KEYS) if (k.el) k.el.classList.remove('hot');
      return null;
    }
    const hit = trayKeyAt(x, y);
    for (const k of TRAY_KEYS) if (k.el) k.el.classList.toggle('hot', !!hit && hit.id === k.id);
    return hit;
  }

  async function triggerTrayKey(k) {
    window.pet.event('tray-key', { id: k.id });
    if (k.id === 'back') {
      showBubble('那我先溜啦，下次见～', 1400);
      setTimeout(() => window.pet.runCommand({ action: 'quit' }), 320);
      return;
    }
    if (k.id === 'edit') {
      await window.pet.runCommand({ action: 'edit-dialog' });
      return;
    }
    if (k.id === 'erase') {
      const r = await window.pet.runCommand({ action: 'stopall' });
      if (r && r.ok === false) dbg.log('erase failed', String(r.error || ''));
      showBubble('动作都擦掉啦～', 1600);
      window.pet.event('tray-erase', {});
    }
  }

  // ------------------------------------------------------------ utilities --
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function showStatus(text) {
    els.status.textContent = text;
    els.status.classList.remove('hidden');
    els.status.classList.add('show');
  }

  // -------------------------------------------------------------- progress --
  // 桌宠在等 DSH 回话时用这几句轮换，别让它看起来像卡死了。
  const PROGRESS_LINES = [
    '鱼脑想象中……',
    '正在翻找记忆……',
    '敲敲键盘……',
    '整理思绪中……',
    '吐个泡泡先……',
    '快好了，别催……',
  ];

  function startProgress(label) {
    S.progress.on = true;
    S.progress.idx = 0;
    S.progress.label = String(label || '');
    clearInterval(S.progress.timer);
    if (els.bubbleProgress) els.bubbleProgress.classList.remove('hidden');
    if (els.bubbleText) els.bubbleText.textContent = '';
    const paint = () => {
      if (!els.bubbleProgressText) return;
      const base = S.progress.label ? S.progress.label + ' · ' : '';
      els.bubbleProgressText.textContent = base + PROGRESS_LINES[S.progress.idx % PROGRESS_LINES.length];
      S.progress.idx += 1;
    };
    paint();
    S.progress.timer = setInterval(paint, 2200);
    // 进度态自己撑住气泡，不受 duration 到期影响
    clearTimeout(S.bubble.timer);
    S.bubble.timer = null;
    S.bubble.visible = true;
    window.pet.bubbleState(true, text);
    S.bubble.text = '';
    els.bubble.classList.remove('hidden', 'hidden-bubble');
    els.bubble.classList.add('show');
    els.bubbleChoices.innerHTML = '';
    positionBubble();
  }

  function stopProgress() {
    S.progress.on = false;
    clearInterval(S.progress.timer);
    S.progress.timer = null;
    if (els.bubbleProgress) els.bubbleProgress.classList.add('hidden');
  }

  // --------------------------------------------------------------- bubble --
  function hideBubble() {
    clearTimeout(S.bubble.timer);
    clearInterval(S.bubble.typeTimer);
    S.bubble.timer = null;
    S.bubble.typeTimer = null;
    S.bubble.visible = false;
    window.pet.bubbleState(false, '');
    S.bubble.text = '';
    stopProgress();
    els.bubble.classList.remove('show');
    els.bubble.classList.add('hidden-bubble');
    els.bubbleChoices.innerHTML = '';
  }

  function typeText(text) {
    clearInterval(S.bubble.typeTimer);
    const chars = Array.from(text);
    if (chars.length > 120) {
      els.bubbleText.textContent = text;
      return;
    }
    let i = 0;
    els.bubbleText.textContent = '';
    S.bubble.typeTimer = setInterval(() => {
      i += 1;
      els.bubbleText.textContent = chars.slice(0, i).join('');
      if (i >= chars.length) {
        clearInterval(S.bubble.typeTimer);
        S.bubble.typeTimer = null;
      }
    }, 22);
  }

  function showBubble(text, duration = 6000, choices = []) {
    clearTimeout(S.bubble.timer);
    stopProgress();
    S.bubble.visible = true;
    S.bubble.text = text;
    els.bubble.classList.remove('hidden', 'hidden-bubble');
    els.bubble.classList.add('show');
    els.bubbleChoices.innerHTML = '';
    typeText(text);
    positionBubble();

    if (Array.isArray(choices) && choices.length) {
      choices.forEach((c, i) => {
        const label = typeof c === 'string' ? c : c.label || c.text || String(c);
        const btn = document.createElement('button');
        btn.className = 'choice';
        btn.textContent = label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = (c && c.act) || '';
          window.pet.event('bubble-choice', { index: i, text: label, act });
          // 「看全文」由主进程复制+拉 DSH，这里先给个即时反馈，别等跨进程回传
          if (act === 'full') showBubble('全文已复制到剪贴板', 3500);
          else hideBubble();
        });
        els.bubbleChoices.appendChild(btn);
      });
      requestAnimationFrame(positionBubble);
    }

    if (duration > 0) {
      S.bubble.timer = setTimeout(hideBubble, duration);
    }
  }

  // keep the bubble right above the model's head
  function positionBubble() {
    if (!S.bounds) return;
    const H = innerHeight;
    const bottom = Math.max(6, H - S.bounds.y + 8);
    els.bubble.style.bottom = Math.round(bottom) + 'px';
    const maxH = Math.max(70, H - bottom - 8);
    els.bubble.style.maxHeight = Math.round(maxH) + 'px';
    els.bubble.style.overflowY = els.bubble.scrollHeight > maxH ? 'auto' : 'hidden';
  }

  // ----------------------------------------------------------- expressions --
  async function loadExprParams(def) {
    if (!S.exprCache.has(def.id)) {
      const raw = await fetch(MODEL_DIR + def.file).then((r) => r.json());
      S.exprCache.set(def.id, raw.Parameters || []);
    }
    return S.exprCache.get(def.id);
  }

  function findExpr(name) {
    if (name == null) return null;
    const n = String(name).trim();
    return (
      S.manifest.expressions.find((e) => e.name === n) ||
      S.manifest.expressions.find((e) => e.id === n) ||
      S.manifest.expressions.find((e) => e.name.includes(n)) ||
      null
    );
  }

  // 淡出中的表情还留在 S.active 里（weight 归零才删），但按钮该立刻灭掉，
  // 所以对外报的「生效中」只算 target > 0 的那些。
  function activeNames() {
    const out = [];
    for (const [name, st] of S.active) if (st.target > 0) out.push(name);
    return out;
  }

  async function setExpression(name, on, tag) {
    const def = findExpr(name);
    if (!def) return { ok: false, error: 'unknown expression: ' + name };
    const existing = S.active.get(def.name);
    if (on) {
      if (existing) {
        existing.target = 1;
        // 已被别的来源点亮的表情不改归属：否则情绪收回时会把作息的表情一起关掉
      } else {
        const params = await loadExprParams(def);
        S.active.set(def.name, { def, params, weight: 0, target: 1, tag, fadeIn: def.fadeIn || 0.25, fadeOut: def.fadeOut || 0.25 });
      }
    } else if (existing) {
      // 带 tag 的关闭只管自己点亮的那一份，别把别的来源的表情关掉
      if (tag && existing.tag !== tag) return { ok: true, name: def.name, on: false, skipped: tag, active: activeNames() };
      existing.target = 0;
    }
    return { ok: true, name: def.name, on: !!on, active: activeNames() };
  }

  function clearExpressions(tag) {
    for (const [name, st] of S.active) {
      if (!tag || st.tag === tag) st.target = 0;
    }
  }

  function applyExpressions(core) {
    if (!S.active.size) return;
    for (const [name, st] of S.active) {
      if (st.weight <= 0.001) continue;
      for (const p of st.params) {
        const id = p.Id;
        const index = S.paramIdx[id] ?? core.getParameterIndex(id);
        if (index == null || index < 0) continue;
        S.paramIdx[id] = index;
        const cur = core.getParameterValueByIndex(index);
        let v;
        const w = st.weight;
        if (p.Blend === 'Add') v = cur + p.Value * w;
        else if (p.Blend === 'Multiply') v = cur * (1 + (p.Value - 1) * w);
        else if (p.Blend === 'Overwrite') v = cur + (p.Value - cur) * w;
        else v = cur + p.Value * w;
        const min = core.getParameterMinimumValue(index);
        const max = core.getParameterMaximumValue(index);
        core.setParameterValueByIndex(index, clamp(v, min, max), 1);
      }
    }
  }

  function tickExpressions(dt) {
    for (const [name, st] of S.active) {
      const speed = st.target > st.weight ? 1 / Math.max(0.05, st.fadeIn) : 1 / Math.max(0.05, st.fadeOut);
      if (st.target > st.weight) st.weight = Math.min(st.target, st.weight + speed * dt);
      else if (st.target < st.weight) st.weight = Math.max(st.target, st.weight - speed * dt);
      if (st.target === 0 && st.weight <= 0.001) S.active.delete(name);
    }
  }

  // ------------------------------------------------------------ eye follow --
  function headAnchor() {
    const b = S.bounds;
    if (!b) return { x: innerWidth / 2, y: innerHeight * 0.25 };
    // 眼睛位置（大约在模型内容高度的 42% 处），让上下跟随以她的视线为基准
    return { x: b.x + b.width / 2, y: b.y + b.height * 0.42 };
  }

  function followTarget() {
    const now = performance.now();
    let sx;
    let sy;
    if (S.look && now < S.look.until) {
      sx = S.look.x;
      sy = S.look.y;
    } else {
      sx = S.cursor.x;
      sy = S.cursor.y;
    }
    if (!sx && !sy) return { x: 0, y: 0 };
    const head = headAnchor();
    // screen -> client
    const cx = sx - window.screenX;
    const cy = sy - window.screenY;
    const dx = clamp((cx - head.x) / (innerWidth * 0.55), -1, 1);
    const dy = clamp((cy - head.y) / (innerHeight * 0.45), -1, 1);
    return { x: dx, y: dy };
  }

  function applyFollow(core) {
    const t = followTarget();
    S.follow.x += (t.x - S.follow.x) * 0.12;
    S.follow.y += (t.y - S.follow.y) * 0.12;
    const p = S.params;
    const set = (id, value) => {
      if (!id) return;
      const idx = S.paramIdx[id] ?? core.getParameterIndex(id);
      if (idx == null || idx < 0) return;
      S.paramIdx[id] = idx;
      core.setParameterValueByIndex(idx, value, 1);
    };
    set(p.angleX, S.follow.x * 26);
    set(p.angleY, -S.follow.y * 20);
    set(p.angleZ, S.follow.x * S.follow.y * -12);
    set(p.bodyX, S.follow.x * 8);
    set(p.eyeX, S.follow.x * 0.9);
    set(p.eyeY, -S.follow.y * 0.9);
    if (S.debugParams) {
      const now = performance.now();
      for (const [id, item] of S.debugParams) {
        if (now > item.until) S.debugParams.delete(id);
        else set(id, item.value);
      }
    }
  }

  // --------------------------------------------------------------- layout --
  function contentBounds() {
    const im = S.model.internalModel;
    const W = im.originalWidth;
    const H = im.originalHeight;
    const n = im.getDrawableIDs().length;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      try {
        if (im.coreModel.getDrawableOpacity(i) < 0.02) continue;
        const v = im.getDrawableVertices(i);
        for (let k = 0; k < v.length; k += 2) {
          if (v[k] < minX) minX = v[k];
          if (v[k] > maxX) maxX = v[k];
          if (v[k + 1] < minY) minY = v[k + 1];
          if (v[k + 1] > maxY) maxY = v[k + 1];
        }
      } catch {}
    }
    if (!isFinite(minX)) return { x: 0, y: 0, width: W, height: H };
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  function layout() {
    if (!S.model || !S.app) return;
    const W = S.app.screen.width;
    const H = S.app.screen.height;
    const im = S.model.internalModel;
    const origW = im.originalWidth || 2048;
    const origH = im.originalHeight || 2048;
    const cb = contentBounds();
    const targetH = Math.min(H - 150, H * 0.88);
    const targetW = W * 0.95;
    const scale = Math.min(targetH / cb.height, targetW / cb.width);
    S.model.scale.set(scale);
    // anchor (0.5, 1) => local point (origW/2, origH) sits at model.x / model.y
    const anchorX = origW / 2;
    const anchorY = origH;
    const worldX = (lx) => (lx - anchorX) * scale;
    const worldY = (ly) => (ly - anchorY) * scale;
    S.model.x = W / 2 - ((cb.x + cb.width / 2 - anchorX) * scale);
    S.model.y = H + 6 - worldY(cb.y + cb.height);
    // recompute world-space bbox for hit testing
    S.bounds = {
      x: worldX(cb.x) + S.model.x,
      y: worldY(cb.y) + S.model.y,
      width: cb.width * scale,
      height: cb.height * scale,
    };
    dbg.log('layout', {
      scale: +scale.toFixed(4),
      cb: { x: Math.round(cb.x), y: Math.round(cb.y), w: Math.round(cb.width), h: Math.round(cb.height) },
      orig: { w: origW, h: origH },
      bounds: {
        x: Math.round(S.bounds.x),
        y: Math.round(S.bounds.y),
        w: Math.round(S.bounds.width),
        h: Math.round(S.bounds.height),
      },
      W,
      H,
    });
    positionTrayKeys();
    positionBubble();
  }

  function inModelBounds(x, y) {
    const b = S.bounds;
    if (!b) return false;
    const padX = b.width * 0.06;
    const padY = b.height * 0.02;
    return x >= b.x + padX && x <= b.x + b.width - padX && y >= b.y + padY && y <= b.y + b.height;
  }

  function overBubble(x, y) {
    if (!S.bubble.visible) return false;
    const r = els.bubble.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  // --------------------------------------------------------------- pointer --
  function updateHover(x, y) {
    const key = updateTrayHover(x, y);
    const over = !!key || inModelBounds(x, y) || overBubble(x, y);
    if (over !== S.over) {
      S.over = over;
      window.pet.setOver(over);
    }
  }

  function bindPointer(canvas) {
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      S.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      S.dragMoved = false;
      S.dragging = false;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {}
    });

    canvas.addEventListener('pointermove', (e) => {
      updateHover(e.clientX, e.clientY);
      if (!S.downAt) return;
      const dx = e.clientX - S.downAt.x;
      const dy = e.clientY - S.downAt.y;
      if (!S.dragging && Math.hypot(dx, dy) > 6) {
        S.dragging = true;
        S.dragMoved = true;
        window.pet.dragStart();
        window.pet.event('drag-start', {});
      }
    });

    const endPointer = (e) => {
      if (!S.downAt) return;
      const wasDragging = S.dragging;
      const dt = performance.now() - S.downAt.t;
      S.downAt = null;
      S.dragging = false;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {}
      if (wasDragging) {
        window.pet.dragEnd();
        window.pet.event('drag-end', {});
        return;
      }
      if (dt < 500 && e.type === 'pointerup') {
        const x = e.clientX;
        const y = e.clientY;
        if (overBubble(x, y)) return;
        const key = trayKeyAt(x, y);
        if (key) {
          triggerTrayKey(key);
          return;
        }
        if (inModelBounds(x, y)) {
          window.pet.event('tap', { x, y });
          poke();
        }
      }
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);

    let wheelAt = 0;
    let hudTimer = null;

    // 缩放后在画面中间浮一下百分比，不然滚了半天不知道缩到多少
    function showZoomHud(percent) {
      if (!els.zoomHud) return;
      els.zoomHud.textContent = percent + '%';
      els.zoomHud.classList.remove('hidden');
      els.zoomHud.classList.add('show');
      clearTimeout(hudTimer);
      hudTimer = setTimeout(() => {
        els.zoomHud.classList.remove('show');
        setTimeout(() => els.zoomHud && els.zoomHud.classList.add('hidden'), 180);
      }, 1200);
    }

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (S.clickThrough) return;
      const now = performance.now();
      if (now - wheelAt < 220) return; // 一次滚轮会连发多帧，节流
      wheelAt = now;
      window.pet.runCommand({ action: 'zoom', step: e.deltaY > 0 ? -0.05 : 0.05 }).then((r) => {
        const res = r && r.result;
        if (res && typeof res.percent === 'number') showZoomHud(res.percent);
      }).catch(() => {});
    }, { passive: false });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (S.clickThrough) return;
      window.pet.contextMenu();
    });

    canvas.addEventListener('dblclick', (e) => {
      if (inModelBounds(e.clientX, e.clientY)) {
        window.pet.event('double-tap', {});
        playMotion('selfie');
        showBubble('咔嚓～今天的我也是超可爱！', 3500);
        setExpression('爱心眼', true, 'poke');
        setTimeout(() => setExpression('爱心眼', false, 'poke'), 3200);
      }
    });

    window.addEventListener('blur', () => {
      if (S.dragging) {
        S.dragging = false;
        S.downAt = null;
        window.pet.dragEnd();
      }
    });
  }

  // --------------------------------------------------------------- motions --
  function playMotion(name) {
    if (!S.model) return { ok: false, error: 'model not loaded' };
    const def =
      S.manifest.motions.find((m) => m.id === name) ||
      S.manifest.motions.find((m) => m.name === name) ||
      S.manifest.motions.find((m) => name && m.id.includes(String(name)));
    if (!def) return { ok: false, error: 'unknown motion: ' + name };
    const group = def.id === 'idle' ? 'Idle' : def.id;
    const priority = PIXI.live2d.MotionPriority?.FORCE ?? 3;
    S.model.motion(group, 0, priority);
    return { ok: true, played: def.id, name: def.name, duration: def.duration };
  }

  // ------------------------------------------------------------------ poke --
  const POKE_LINES = [
    '呀！吓我一跳～',
    '诶嘿，戳我干嘛呀',
    '别戳啦别戳啦 (｡>_<｡)',
    '嗯？有事找我吗',
    '咕噜咕噜…鲸鱼在听哦',
    '再戳一下我就生气了哦',
    '今天也要一起加油呀！',
    '唔…好痒的啦',
  ];

  // 触摸冷却：1.5s 内重复点击不再触发新的随机表情/台词，避免连点把表情叠成一团。
  const POKE_CD = 1500;

  async function poke() {
    const now = performance.now();
    if (now - S.lastPokeAt < POKE_CD) return { ok: false, cooldown: true };
    S.lastPokeAt = now;
    const exprs = ['脸红', '星星眼', '问号', '调皮', '爱心眼', '流汗'];
    const line = POKE_LINES[Math.floor(Math.random() * POKE_LINES.length)];
    const expr = exprs[Math.floor(Math.random() * exprs.length)];
    showBubble(line, 2800);
    await setExpression(expr, true, 'poke');
    setTimeout(() => clearExpressions('poke'), 2600);
    if (Math.random() < 0.18) playMotion('spray');
    return { ok: true, expr, line };
  }

  // --------------------------------------------------------------- commands --
  async function handleCommand(msg) {
    switch (msg.action) {
      case 'say': {
        showBubble(msg.text || '', msg.duration ?? 6000, msg.choices || []);
        return { bubble: { visible: true, text: msg.text }, active: activeNames() };
      }
      case 'progress': {
        if (msg.on === false) {
          stopProgress();
          if (!S.bubble.text) hideBubble();
          return { progress: false };
        }
        startProgress(String(msg.label || ''));
        return { progress: true, label: msg.label || '' };
      }
      case 'activity': {
        // 进度条文案换成「她现在在做什么」，不重启轮播，免得句子被截断
        if (!S.progress.on) return { activity: false };
        S.progress.label = String(msg.label || '');
        if (els.bubbleProgressText) {
          const base = S.progress.label ? S.progress.label + ' · ' : '';
          els.bubbleProgressText.textContent = base + PROGRESS_LINES[S.progress.idx % PROGRESS_LINES.length];
        }
        return { activity: true, label: S.progress.label };
      }
      case 'expression': {
        if (msg.clear) {
          clearExpressions();
          setTimeout(() => S.active.clear(), 400);
          return { active: [] };
        }
        // 只带 tag、不带名字、且是关闭：按 tag 批量收回（情绪反馈用）
        if (msg.tag && msg.on === false && !(msg.names && msg.names.length)) {
          clearExpressions(msg.tag);
          return { active: activeNames(), cleared: msg.tag };
        }
        const names = msg.names && msg.names.length ? msg.names : [];
        if (!names.length) return { active: activeNames(), available: S.manifest.expressions.map((e) => e.name) };
        const results = [];
        for (const n of names) results.push(await setExpression(n, msg.on !== false, msg.tag));
        return { active: activeNames(), results };
      }
      case 'motion':
        return playMotion(msg.name || msg.id);
      case 'poke':
        return poke();
      case 'look': {
        if (msg.reset) {
          S.look = null;
          return { look: null };
        }
        S.look = { x: Number(msg.x), y: Number(msg.y), until: performance.now() + (msg.hold || 4000) };
        return { look: { x: msg.x, y: msg.y, hold: msg.hold || 4000 } };
      }
      case 'random-expression': {
        const all = S.manifest.expressions.map((e) => e.name);
        if (!all.length) return { active: [] };
        const pick = all[Math.floor(Math.random() * all.length)];
        await setExpression(pick, true, 'random');
        setTimeout(() => setExpression(pick, false, 'random'), 4200);
        return { picked: pick };
      }
      case 'reset': {
        clearExpressions();
        for (const st of S.active.values()) st.target = 0;
        S.active.clear();
        S.look = null;
        S.debugParams.clear();
        S.follow.x = 0;
        S.follow.y = 0;
        hideBubble();
        try {
          S.model.internalModel.motionManager.stopAllMotions();
        } catch (e) {
          dbg.log('stopAllMotions failed', String(e));
        }
        try {
          S.model.motion('Idle', 0, PIXI.live2d.MotionPriority?.IDLE ?? 1);
        } catch {}
        return { active: [], bubble: { visible: false, text: '' }, stopped: true };
      }
      case 'traykeys': {
        S.trayKeysOn = msg.on !== false;
        if (els.trayKeys) els.trayKeys.classList.toggle('off', !S.trayKeysOn);
        if (!S.trayKeysOn) updateTrayHover(-1, -1);
        positionTrayKeys();
        return { enabled: S.trayKeysOn };
      }
      case 'ping':
        return { pong: true };
      case 'param': {
        S.debugParams.set(msg.param, { value: Number(msg.value), until: performance.now() + (msg.hold || 4000) });
        return { param: msg.param, value: msg.value };
      }
      case 'clearparams': {
        S.debugParams.clear();
        return { cleared: true };
      }
      case 'inspect': {
        const r = els.bubble.getBoundingClientRect();
        const cs = getComputedStyle(els.bubble);
        return {
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          css: { height: cs.height, maxHeight: cs.maxHeight, top: cs.top, bottom: cs.bottom, overflow: cs.overflowY, display: cs.display },
          scrollH: els.bubble.scrollHeight,
          clientH: els.bubble.clientHeight,
          children: [...els.bubble.children].map((c) => {
            const cr = c.getBoundingClientRect();
            return { tag: c.tagName, cls: c.className, y: Math.round(cr.y), h: Math.round(cr.height), w: Math.round(cr.width), text: (c.textContent || '').slice(0, 20) };
          }),
          bounds: S.bounds,
          model: S.model
            ? {
                x: S.model.x,
                y: S.model.y,
                sx: S.model.scale.x,
                sy: S.model.scale.y,
                ow: S.model.internalModel.originalWidth,
                oh: S.model.internalModel.originalHeight,
              }
            : null,
          trayKeys: TRAY_KEYS.map((k) => ({ id: k.id, rect: k.rect, enabled: S.trayKeysOn, hot: !!(k.el && k.el.classList.contains('hot')) })),
          clickThrough: S.clickThrough,
          over: S.over,
          cursor: S.cursor,
          fps: S.fps,
          values: (() => {
            try {
              const c = S.model.internalModel.coreModel;
              const get = (id) => {
                const i = c.getParameterIndex(id);
                return i < 0 ? null : +c.getParameterValueByIndex(i).toFixed(3);
              };
              return {
                angleX: get('ParamAngleX'),
                angleY: get('ParamAngleY'),
                eyeY: get('ParamEyeBallY'),
                follow: { x: +S.follow.x.toFixed(2), y: +S.follow.y.toFixed(2) },
              };
            } catch (e) {
              return null;
            }
          })(),
          inner: { w: innerWidth, h: innerHeight },
        };
      }
      default:
        return { error: 'unknown command: ' + msg.action };
    }
  }

  // ------------------------------------------------------------------ boot --
  async function boot() {
    buildTrayKeys();
    try {
      S.manifest = await fetch(MODEL_DIR + 'manifest.json').then((r) => r.json());
      S.params = S.manifest.params || {};
    } catch (e) {
      showStatus('manifest 加载失败: ' + e.message);
      return;
    }

    if (!window.Live2DCubismCore) {
      showStatus('Live2D core 未加载');
      return;
    }

    const app = new PIXI.Application({
      backgroundAlpha: 0,
      antialias: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
      autoDensity: true,
      width: window.innerWidth,
      height: window.innerHeight,
      powerPreference: 'high-performance',
    });
    S.app = app;
    els.stage.appendChild(app.view);

    window.addEventListener('resize', () => {
      app.renderer.resize(window.innerWidth, window.innerHeight);
      layout();
    });

    try {
      const model = await PIXI.live2d.Live2DModel.from(MODEL_DIR + 'pet.model3.json', {
        autoInteract: false,
        autoUpdate: true,
      });
      S.model = model;
      model.anchor.set(0.5, 1);
      app.stage.addChild(model);
      layout();

      model.internalModel.on('afterMotionUpdate', () => applyFollow(model.internalModel.coreModel));
      model.internalModel.on('beforeModelUpdate', () => applyExpressions(model.internalModel.coreModel));

      app.ticker.add(() => {
        const dt = app.ticker.deltaMS / 1000;
        tickExpressions(dt);
        S.frames += 1;
        S.accMs += app.ticker.deltaMS;
        if (S.accMs >= 1000) {
          S.fps = Math.round((S.frames * 1000) / S.accMs);
          S.frames = 0;
          S.accMs = 0;
        }
      });

      try {
        model.motion('Idle', 0, PIXI.live2d.MotionPriority?.IDLE ?? 1);
      } catch (e) {
        dbg.log('idle motion error', String(e));
      }

      bindPointer(app.view);
      window.addEventListener('mousemove', (e) => {
        updateHover(e.clientX, e.clientY);
        if (!S.dragging) return;
      });
      window.addEventListener('mouseleave', () => updateHover(-1, -1));

      const b = model.getBounds();
      dbg.log('loaded', { w: Math.round(b.width), h: Math.round(b.height) });

      S.ready = true;
      window.pet.ready({
        expressions: S.manifest.expressions.map((e) => e.name),
        motions: S.manifest.motions.map((m) => ({ id: m.id, name: m.name })),
      });

      setTimeout(() => {
        const quiet = new URLSearchParams(location.search).get('silent') === '1';
        if (quiet || S.bubble.visible || S.progress.on) return;
        showBubble('鲸鱼娘来啦～今天也请多指教！', 5000);
        window.pet.event('greeting', {});
      }, 900);
    } catch (e) {
      dbg.log('model load failed', String(e && e.stack ? e.stack : e));
      showStatus('模型加载失败：\n' + (e && e.message ? e.message : e));
    }
  }

  // ------------------------------------------------------------- IPC hooks --
  if (window.pet) {
    window.pet.onCmd(async (msg) => {
      try {
        const result = await handleCommand(msg);
        window.pet.result(msg.id, true, result);
      } catch (e) {
        dbg.log('cmd error', String(e && e.stack ? e.stack : e));
        window.pet.result(msg.id, false, null, String(e && e.message ? e.message : e));
      }
    });

    window.pet.onCursor((p) => {
      S.cursor = p;
      if (!S.dragging) {
        updateHover(p.x - window.screenX, p.y - window.screenY);
      }
    });

    window.pet.onResize(() => {
      setTimeout(() => {
        if (S.app) S.app.renderer.resize(window.innerWidth, window.innerHeight);
        layout();
      }, 50);
    });

    // 主进程切换置顶 / 穿透时同步过来：穿透时鼠标根本不在窗口上，热区不该再发光
    window.pet.onLayer((s) => {
      S.clickThrough = !!(s && s.clickThrough);
      if (S.clickThrough) updateTrayHover(-1, -1);
    });
  }

  boot();
})();
