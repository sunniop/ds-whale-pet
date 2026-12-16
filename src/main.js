'use strict';

const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, globalShortcut, clipboard, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { createSchedule } = require('./schedule');
const { createUpdater, friendlyError } = require('./updater');

const APP_DIR = path.join(__dirname, '..');
// 运行时数据（窗口位置、端口令牌、API Key、调试日志）一律不写进程序目录，
// 免得哪天把整个文件夹打包发出去时带出自己的使用痕迹。
// 想强制放回程序目录：设 PET_DATA_DIR=<路径>。
function runtimeDir() {
  if (process.env.PET_DATA_DIR) return path.resolve(process.env.PET_DATA_DIR);
  try {
    return path.join(app.getPath('userData'), 'pet-data');
  } catch {
    return path.join(APP_DIR, 'data');
  }
}
const DATA_DIR = runtimeDir();
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const SECRET_PATH = path.join(DATA_DIR, 'secret.json');
const PORT_FILE = path.join(DATA_DIR, 'port.txt');
const ICON_PATH = path.join(APP_DIR, 'assets', 'icon.png');
// DSH 侧 dsh-pet-link 插件启动时写下的交接文件：宿主地址 + 一次性口令。
const HANDOFF_PATH = process.env.DSH_PET_LINK_HANDOFF || path.join(app.getPath('home'), '.dsh', 'pet-link.json');
// 从桌宠唤起的新会话用哪个 preset。standard 是 DSH 默认的完整模式；
// 需要更纯的输出时改成 minimal。
const PICK_PRESET = 'standard';
fs.mkdirSync(DATA_DIR, { recursive: true });

const DEFAULT_SIZE = { width: 520, height: 660 };
// 本地 API 的访问令牌：每次启动随机生成，写在 data/port.txt 里给本机 CLI 用。
// 这样浏览器里的任意网页没法直接命令桌宠（自定义 header 会触发 preflight，
// 而我们不返回任何 CORS 放行头，跨域请求会被浏览器拦下）。
const API_TOKEN = crypto.randomBytes(16).toString('hex');
const DEBUG_LOG = process.env.PET_DEBUG === '1';
let win = null;
let panel = null;
const speak = require('./speech').install({
  ipcMain, safeStorage:require('electron').safeStorage, dir:DATA_DIR, pet:()=>win, panel:()=>panel
});
let compose = null;
let tray = null;
let server = null;
let port = 0;
let ready = false;
let quitting = false;
// 进度条是否在转：转的时候不插话
let progressOn = false;

let state = {
  expressions: [],
  motions: [],
  active: [],
  bubble: { visible: false, text: '' },
  trayKeys: true,
  layer: 'top',
  opacity: 1,
  clickThrough: false,
  dshSession: '',
  dshWorkspace: '',
  // 桌宠专属主会话：固定在一个会话里聊，不跟 GUI 当前会话走
  dshMainSession: '',
  dshMainWorkspace: '',
};

const events = [];
let eventSeq = 0;
let cmdSeq = 0;
const pendingCmds = new Map();

// ---------------------------------------------------------------- config ----
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(patch) {
  const cfg = { ...loadConfig(), ...patch };
  try {
    const temp = CONFIG_PATH + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(cfg, null, 2));
    fs.renameSync(temp, CONFIG_PATH);
  } catch (e) {
    if (patch.whaleMemory || patch.affection) throw e;
    console.error('save config failed', e);
  }
  return cfg;
}

// 多显示器：优先取桌宠当前所在的那块屏幕，取不到再退回主屏。
// 之前一律用 getPrimaryDisplay，桌宠拖到副屏后「回到右下角」和缩放都会把它拽回主屏。
function workArea(bounds) {
  try {
    if (bounds) return screen.getDisplayMatching(bounds).workArea;
    if (win && !win.isDestroyed()) return screen.getDisplayMatching(win.getBounds()).workArea;
  } catch {}
  return screen.getPrimaryDisplay().workArea;
}

function defaultBounds() {
  const wa = workArea();
  const w = DEFAULT_SIZE.width;
  const h = DEFAULT_SIZE.height;
  return { x: Math.round(wa.x + wa.width - w - 24), y: Math.round(wa.y + wa.height - h - 8), width: w, height: h };
}

function clampToScreen(b) {
  const wa = workArea(b);
  return {
    x: Math.min(Math.max(b.x, wa.x - 40), wa.x + wa.width - 120),
    y: Math.min(Math.max(b.y, wa.y - 40), wa.y + wa.height - 120),
  };
}

// keep the window's bottom edge above the taskbar
function keepAboveTaskbar() {
  if (!win) return;
  const b = win.getBounds();
  const wa = workArea(b);
  let { x, y } = b;
  let changed = false;
  if (y + b.height > wa.y + wa.height - 4) {
    y = wa.y + wa.height - b.height - 4;
    changed = true;
  }
  if (x + b.width > wa.x + wa.width - 4) {
    x = wa.x + wa.width - b.width - 4;
    changed = true;
  }
  if (changed) {
    win.setPosition(Math.round(x), Math.round(y));
    saveConfig({ x: Math.round(x), y: Math.round(y) });
  }
}

// 缩放时贴着哪条边就固定哪条边：窗口在右侧就往左长，在左侧就往右长，
// 否则每次滚轮都会把桌宠从原来贴着的位置推开，越缩越偏。
function scaleAnchor(b, wa) {
  const nearRight = wa.x + wa.width - (b.x + b.width) <= 48;
  const nearLeft = b.x - wa.x <= 48;
  const nearBottom = wa.y + wa.height - (b.y + b.height) <= 48;
  const nearTop = b.y - wa.y <= 48;
  return {
    ax: nearRight ? 'right' : nearLeft ? 'left' : 'center',
    ay: nearBottom ? 'bottom' : nearTop ? 'top' : 'center',
  };
}

async function applyScale(raw, opts = {}) {
  if (!win || win.isDestroyed()) throw new Error('pet not ready');
  if (moveTimer) {
    clearInterval(moveTimer);
    moveTimer = null;
  }
  const b = win.getBounds();
  const wa = workArea(b);
  // 先按当前屏幕能装下多大收敛一次，否则 1.8× 在小屏上会顶出屏幕
  const maxByW = (wa.width - 8) / DEFAULT_SIZE.width;
  const maxByH = (wa.height - 8) / DEFAULT_SIZE.height;
  const cap = Math.max(0.5, Math.min(1.8, maxByW, maxByH));
  const value = Math.max(0.5, Math.min(cap, Math.round(Number(raw || 1) * 100) / 100));
  const w = Math.round(DEFAULT_SIZE.width * value);
  const h = Math.round(DEFAULT_SIZE.height * value);
  const auto = scaleAnchor(b, wa);
  const ax = opts.anchor && opts.anchor !== 'auto' ? String(opts.anchor) : auto.ax;
  const ay = opts.anchor && opts.anchor !== 'auto' ? String(opts.anchor) : auto.ay;
  let x;
  let y;
  if (ax === 'left') x = b.x;
  else if (ax === 'right') x = b.x + b.width - w;
  else x = b.x + Math.round((b.width - w) / 2);
  if (ay === 'top') y = b.y;
  else if (ay === 'bottom') y = b.y + b.height - h;
  else y = b.y + Math.round((b.height - h) / 2);
  x = Math.max(wa.x + 4, Math.min(x, wa.x + wa.width - w - 4));
  y = Math.max(wa.y + 4, Math.min(y, wa.y + wa.height - h - 4));
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: h });
  saveConfig({ width: w, height: h, x: Math.round(x), y: Math.round(y) });
  await new Promise((r) => setTimeout(r, 120));
  if (win && !win.isDestroyed()) win.webContents.send('pet:resize', { width: w, height: h });
  return { width: w, height: h, scale: Math.round(value * 100) / 100, percent: Math.round(value * 100), anchor: ax + '/' + ay };
}

// 拔掉副屏、改分辨率、远程桌面断开之后，窗口坐标可能落在不存在的区域里，
// 这时把它拉回主屏右下角，否则桌宠会「消失」。
function ensureVisible() {
  if (!win || win.isDestroyed()) return false;
  const b = win.getBounds();
  const displays = screen.getAllDisplays();
  const visible = displays.some((d) => {
    const a = d.workArea;
    const ix = Math.max(0, Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x));
    const iy = Math.max(0, Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y));
    return ix > 80 && iy > 80;
  });
  if (visible) return false;
  const def = defaultBounds();
  win.setBounds({ x: def.x, y: def.y, width: b.width, height: b.height });
  saveConfig({ x: def.x, y: def.y });
  return true;
}

// ----------------------------------------------------------------- events ----
function logEvent(type, payload) {
  const ev = { id: ++eventSeq, type, payload, time: Date.now() };
  events.push(ev);
  if (events.length > 200) events.splice(0, events.length - 200);
  return ev;
}

// ------------------------------------------------------------ window layer --
// 两档窗口层次：
//   top    置顶（默认）—— 永远压在最上面，不会被别的窗口盖住
//   normal 普通窗口   —— 像浏览器一样参与正常 Z 序，会被前台窗口盖住
// 另有一个「只留图像」开关：开启后整窗鼠标穿透，点击直接落到下面的窗口。

function applyLayer(layer, opts = {}) {
  if (!win) return null;
  const mode = layer === 'normal' ? 'normal' : 'top';
  state.layer = mode;
  try {
    win.setAlwaysOnTop(mode === 'top', 'floating');
  } catch {}
  if (!opts.silent) saveConfig({ layer: mode });
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:layer', { layer: mode, clickThrough: !!state.clickThrough });
  }
  return { layer: mode, clickThrough: !!state.clickThrough };
}

// 透明度：0.3 ~ 1.0（低于 0.3 基本看不见了，做个下限）
function applyOpacity(value, opts = {}) {
  if (!win) return null;
  let v = Number(value);
  if (!Number.isFinite(v)) v = 1;
  v = Math.max(0.3, Math.min(1, v));
  state.opacity = v;
  try {
    win.setOpacity(v);
  } catch {}
  if (!opts.silent) saveConfig({ opacity: v });
  return { opacity: v };
}

// 「只留图像」：整窗穿透，鼠标点击直接落到下层窗口
function applyClickThrough(on, opts = {}) {
  if (!win) return null;
  state.clickThrough = !!on;
  try {
    if (state.clickThrough) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  } catch {}
  if (!opts.silent) saveConfig({ clickThrough: !!state.clickThrough });
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:layer', { layer: state.layer, clickThrough: !!state.clickThrough });
  }
  return { clickThrough: !!state.clickThrough };
}

function applyLayerAll(cfg) {
  const layer = cfg.layer || 'top';
  const opacity = cfg.opacity == null ? 1 : cfg.opacity;
  const clickThrough = cfg.clickThrough === true;
  applyLayer(layer, { silent: true });
  applyOpacity(opacity, { silent: true });
  applyClickThrough(clickThrough, { silent: true });
}

// ----------------------------------------------------------------- window ----
function createWindow() {
  const cfg = loadConfig();
  const def = defaultBounds();
  const pos = clampToScreen({ x: cfg.x ?? def.x, y: cfg.y ?? def.y });
  const size = { width: cfg.width || def.width, height: cfg.height || def.height };
  state.dshSession = String(cfg.dshSession || '');
  state.dshWorkspace = String(cfg.dshWorkspace || '');
  state.dshMainSession = String(cfg.dshMainSession || '');
  state.dshMainWorkspace = String(cfg.dshMainWorkspace || '');

  win = new BrowserWindow({
    width: size.width,
    height: size.height,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      sandbox: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'index.html'));

  win.once('ready-to-show', () => {
    win.showInactive();
    keepAboveTaskbar();
    applyLayerAll(loadConfig());
    schedulePeek();
  });

  win.on('closed', () => {
    win = null;
  });

  screen.on('display-metrics-changed', () => {
    if (!win) return;
    ensureVisible();
    keepAboveTaskbar();
  });
  screen.on('display-removed', () => {
    if (!win) return;
    ensureVisible();
  });
  screen.on('display-added', () => {
    if (!win) return;
    ensureVisible();
  });
}

// 开机自启：走 Electron 自带的登录项接口（Windows 上就是写 HKCU\...\Run）
function regRun(args) {
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync('reg.exe', args, { windowsHide: true, stdio: 'ignore' });
    return r.status === 0;
  } catch {
    return false;
  }
}

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

// 开机自启：优先自己写 Run 项（项名固定为 DSWhalePet，不与别的 Electron 应用互相覆盖），
// 写不进去再退回 Electron 的登录项接口。
function isAutoLaunch() {
  if (regRun(['query', RUN_KEY, '/v', 'DSWhalePet'])) return true;
  try {
    return !!app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

function setAutoLaunch(on) {
  if (on) {
    regRun(['add', RUN_KEY, '/v', 'DSWhalePet', '/t', 'REG_SZ', '/d', process.execPath, '/f']);
  } else {
    regRun(['delete', RUN_KEY, '/v', 'DSWhalePet', '/f']);
    regRun(['delete', RUN_KEY, '/v', 'electron.app.Electron', '/f']);
  }
  if (isAutoLaunch() === !!on) return true;
  try {
    app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath });
  } catch {}
  return isAutoLaunch() === !!on;
}
function moveTo(x, y, smooth) {
  if (!win) return;
  // 用户/接口主动挪位置，作废待收起；落点若不在边缘，peekTick 会自己清掉状态
  if (peekTimer) {
    clearTimeout(peekTimer);
    peekTimer = null;
  }
  peekSide = null;
  peekHidden = false;
  if (moveTimer) {
    clearInterval(moveTimer);
    moveTimer = null;
  }
  if (!smooth) {
    win.setPosition(Math.round(x), Math.round(y));
    saveConfig({ x: Math.round(x), y: Math.round(y) });
    return;
  }
  const [sx, sy] = win.getPosition();
  const dx = x - sx;
  const dy = y - sy;
  const dur = Math.min(1200, Math.max(220, Math.hypot(dx, dy) * 1.1));
  const t0 = Date.now();
  moveTimer = setInterval(() => {
    if (!win) return clearInterval(moveTimer);
    const t = Math.min(1, (Date.now() - t0) / dur);
    const e = 1 - Math.pow(1 - t, 3);
    win.setPosition(Math.round(sx + dx * e), Math.round(sy + dy * e));
    if (t >= 1) {
      clearInterval(moveTimer);
      moveTimer = null;
      if (win) saveConfig({ x: Math.round(x), y: Math.round(y) });
    }
  }, 16);
}

// ------------------------------------------------------------------ panel ----
// 控制面板是一个普通窗口：带系统标题栏、可缩放、不透明，不再做成弹窗浮层。
function createPanel(mode) {
  if (panel && !panel.isDestroyed()) {
    panel.show();
    panel.focus();
    if (mode) panel.webContents.send('panel:mode', mode);
    return;
  }
  const wa = workArea(win && !win.isDestroyed() ? win.getBounds() : null);
  const w = Math.min(636, wa.width - 24);
  const h = Math.min(694, wa.height - 48);
  const b = win ? win.getBounds() : null;
  let x = b ? b.x - w - 18 : wa.x + wa.width - w - 60;
  let y = b ? b.y : wa.y + 80;
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - w - 8));
  y = Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - h - 8));

  panel = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(x),
    y: Math.round(y),
    minWidth: 380,
    minHeight: 320,
    frame: true,
    transparent: false,
    backgroundColor: '#fff7fa',
    hasShadow: true,
    resizable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: false,
    skipTaskbar: false,
    alwaysOnTop: false,
    show: false,
    title: 'DS 鲸鱼娘 · 控制面板',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'panel-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  panel.loadFile(path.join(__dirname, 'panel.html'), mode ? { query: { mode } } : undefined);
  panel.webContents.on('console-message', (evt, level, message, line, sourceId) => {
    if (level !== 3) return; // only log errors
    try {
      fs.appendFileSync(path.join(DATA_DIR, 'panel.log'), new Date().toISOString() + ' [error] ' + message + ' @' + sourceId + ':' + line + '\n');
    } catch {}
  });
  panel.webContents.on('preload-error', (evt, preloadPath, err) => {
    try {
      fs.appendFileSync(path.join(DATA_DIR, 'panel.log'), new Date().toISOString() + ' preload-error ' + preloadPath + ' ' + err.message + '\n');
    } catch {}
  });
  panel.once('ready-to-show', () => {
    panel.show();
    panel.focus();
    if (mode) panel.webContents.send('panel:mode', mode);
  });
  panel.on('closed', () => {
    panel = null;
  });
}

function togglePanel() {
  if (panel && !panel.isDestroyed() && panel.isVisible()) panel.close();
  else createPanel();
}

// ---------------------------------------------------------- compose panel ----
// 托盘“编辑”键打开的独立小输入面板，不再复用控制面板。
function createCompose(mode) {
  if (compose && !compose.isDestroyed()) {
    compose.show();
    compose.focus();
    if (mode) compose.webContents.send('compose:mode', mode);
    return;
  }
  const wa = workArea(win && !win.isDestroyed() ? win.getBounds() : null);
  const w = 380;
  const h = 78;
  const b = win ? win.getBounds() : null;
  let x = b ? b.x + Math.round((b.width - w) / 2) : wa.x + wa.width - w - 60;
  let y = b ? b.y - h - 14 : wa.y + 120;
  // 桌宠上方放不下就放到下方
  if (b && y < wa.y + 8) y = Math.min(b.y + b.height + 14, wa.y + wa.height - h - 8);
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - w - 8));
  y = Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - h - 8));

  compose = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(x),
    y: Math.round(y),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'DS Whale Pet Compose',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'compose-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  compose.loadFile(path.join(__dirname, 'compose.html'), mode ? { query: { mode } } : undefined);
  compose.once('ready-to-show', () => {
    if (!compose || compose.isDestroyed()) return;
    compose.show();
    compose.focus();
    if (mode) compose.webContents.send('compose:mode', mode);
  });
  compose.on('closed', () => {
    compose = null;
  });
}

// ------------------------------------------------------------------- drag ----
let moveTimer = null;
let dragTimer = null;
let dragStart = null;

function startDrag() {
  if (!win || dragTimer) return;
  // 从窄边上拖就先推回屏幕内，否则拖出来一半还在屏幕外
  cancelPeek(true);
  const p = screen.getCursorScreenPoint();
  const [wx, wy] = win.getPosition();
  dragStart = { mx: p.x, my: p.y, wx, wy };
  dragTimer = setInterval(() => {
    if (!win) return;
    const q = screen.getCursorScreenPoint();
    win.setPosition(dragStart.wx + q.x - dragStart.mx, dragStart.wy + q.y - dragStart.my);
  }, 16);
}

// 松手时如果离屏幕边缘很近就吸过去，省得每次都要对像素对齐
const SNAP_PX = 28;

function snapToEdges() {
  if (!win || win.isDestroyed()) return null;
  const b = win.getBounds();
  const wa = workArea(b);
  let { x, y } = b;
  let hit = [];
  if (Math.abs(x - wa.x) <= SNAP_PX) {
    x = wa.x + 8;
    hit.push('left');
  } else if (Math.abs(wa.x + wa.width - (x + b.width)) <= SNAP_PX) {
    x = wa.x + wa.width - b.width - 8;
    hit.push('right');
  }
  if (Math.abs(y - wa.y) <= SNAP_PX) {
    y = wa.y + 8;
    hit.push('top');
  } else if (Math.abs(wa.y + wa.height - (y + b.height)) <= SNAP_PX) {
    y = wa.y + wa.height - b.height - 8;
    hit.push('bottom');
  }
  if (!hit.length) return null;
  win.setPosition(Math.round(x), Math.round(y));
  saveConfig({ x: Math.round(x), y: Math.round(y) });
  return hit;
}

function endDrag() {
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
  if (win) {
    snapToEdges();
    const [x, y] = win.getPosition();
    saveConfig({ x, y });
    keepAboveTaskbar();
    schedulePeek();
  }
}

// ------------------------------------------------------------- edge peek ----
// 贴左/贴右之后停一会儿就自动往屏幕外滑，只留一条窄边；鼠标碰到窄边再滑回来。
// 只在「吸附到左右边缘」时启用，正常摆在中间不动，免得挡住桌面。
const PEEK_STRIP = 34; // 收起后仍留在屏幕内的宽度
const PEEK_DELAY = 2200;

let peekSide = null; // 'left' | 'right'
let peekHidden = false;
let peekTimer = null;
let peekRestore = null; // 收起前的 x

function peekEnabled() {
  const cfg = loadConfig();
  return cfg.peekOn !== false;
}

function peekSideOf() {
  if (!win || win.isDestroyed()) return null;
  const b = win.getBounds();
  const wa = workArea(b);
  // snapToEdges 会留 8px 边距，判定容差要比它宽
  if (Math.abs(b.x - wa.x) <= 12) return 'left';
  if (Math.abs(wa.x + wa.width - (b.x + b.width)) <= 12) return 'right';
  return null;
}

function cancelPeek(restore = true) {
  if (peekTimer) {
    clearTimeout(peekTimer);
    peekTimer = null;
  }
  if (!peekHidden || !restore || !win || win.isDestroyed()) {
    peekHidden = false;
    peekSide = null;
    return false;
  }
  const b = win.getBounds();
  const x = peekRestore == null ? b.x : peekRestore;
  win.setPosition(Math.round(x), b.y);
  peekHidden = false;
  peekSide = null;
  return true;
}

function schedulePeek() {
  if (peekTimer) return;
  if (!win || win.isDestroyed()) return;
  const side = peekSideOf();
  if (!side || !peekEnabled() || state.clickThrough) {
    peekSide = null;
    return;
  }
  peekSide = side;
  peekTimer = setTimeout(() => {
    peekTimer = null;
    if (!win || win.isDestroyed() || peekHidden) return;
    if (!peekEnabled() || state.clickThrough || dragTimer) return;
    if (peekSideOf() !== side) return; // 期间被挪走了
    const b = win.getBounds();
    const wa = workArea(b);
    peekRestore = b.x;
    const x = side === 'left' ? wa.x - b.width + PEEK_STRIP : wa.x + wa.width - PEEK_STRIP;
    peekHidden = true;
    win.setPosition(Math.round(x), b.y);
  }, PEEK_DELAY);
}

// 80ms 轮询里调用：贴边且鼠标不在她身上时计时收起，鼠标碰到就推回来。
function peekTick(cursor) {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const inside =
    cursor.x >= b.x && cursor.x < b.x + b.width && cursor.y >= b.y && cursor.y < b.y + b.height;

  if (peekHidden) {
    if (inside) cancelPeek(true);
    return;
  }
  if (dragTimer || state.clickThrough || !peekEnabled() || !peekSideOf()) {
    if (peekTimer) {
      clearTimeout(peekTimer);
      peekTimer = null;
    }
    if (!peekHidden) peekSide = null;
    return;
  }
  peekSide = peekSideOf();
  if (inside) {
    // 鼠标就在她身上，别自己躲
    if (peekTimer) {
      clearTimeout(peekTimer);
      peekTimer = null;
    }
    return;
  }
  schedulePeek();
}

// -------------------------------------------------------------------- ipc ----
function sendCmd(action, payload = {}, timeout = 10000) {
  return new Promise((resolve, reject) => {
    if (!win || !ready) return reject(new Error('pet not ready'));
    const id = ++cmdSeq;
    const timer = setTimeout(() => {
      pendingCmds.delete(id);
      reject(new Error('command timeout: ' + action));
    }, timeout);
    pendingCmds.set(id, { resolve, reject, timer });
    win.webContents.send('pet:cmd', { id, action, ...payload });
  });
}

ipcMain.on('pet:bubble-state', (e, visible, text) => {
  if (e.sender === win?.webContents) state.bubble = { visible: !!visible, text: visible ? String(text) : '' };
});

ipcMain.on('pet:ready', (e, info) => {
  ready = true;
  if (info) {
    state.expressions = info.expressions || [];
    state.motions = info.motions || [];
  }
  logEvent('ready', { expressions: state.expressions.length, motions: state.motions.length });
  writePortFile();
  const cfg = loadConfig();
  if (cfg.trayKeys === false) {
    state.trayKeys = false;
    sendCmd('traykeys', { on: false }).catch(() => {});
  } else {
    state.trayKeys = true;
  }
});

ipcMain.on('pet:cmd-result', (e, msg) => {
  const p = pendingCmds.get(msg.id);
  if (!p) return;
  pendingCmds.delete(msg.id);
  clearTimeout(p.timer);
  if (msg.ok) {
    if (msg.result && msg.result.active) state.active = msg.result.active;
    if (msg.result && msg.result.bubble) state.bubble = msg.result.bubble;
    p.resolve(msg.result ?? null);
  } else {
    p.reject(new Error(msg.error || 'command failed'));
  }
});

ipcMain.on('pet:ignore-mouse', (e, over) => {
  if (!win) return;
  // 「只留图像」模式下整窗穿透，渲染进程不能再把它切回来
  if (state.clickThrough) {
    win.setIgnoreMouseEvents(true, { forward: true });
    return;
  }
  win.setIgnoreMouseEvents(!over, { forward: true });
});

ipcMain.on('pet:drag-start', () => startDrag());
ipcMain.on('pet:drag-end', () => endDrag());
// 桌宠上的右键快捷菜单
ipcMain.on('pet:context-menu', () => {
  if (!win) return;
  const menu = Menu.buildFromTemplate([
    { label: '说点什么…', click: () => createCompose() },
    { label: '控制面板', click: () => createPanel() },
    { type: 'separator' },
    { label: '摇一摇', click: () => runCommand({ action: 'poke' }).catch(() => {}) },
    { label: '换个表情', click: () => sendCmd('random-expression', {}).catch(() => {}) },
    {
      label: '大小',
      submenu: [50, 70, 85, 100, 115, 130, 150, 180].map((p) => ({
        label: p + '%',
        type: 'radio',
        checked: win ? Math.abs(win.getBounds().width - Math.round((DEFAULT_SIZE.width * p) / 100)) < 8 : p === 100,
        click: () => applyScale(p / 100).catch(() => {}),
      })),
    },
    { label: '清除表情', click: () => sendCmd('reset', {}).catch(() => {}) },
    { type: 'separator' },
    { label: '隐藏', click: () => win && win.hide() },
  ]);
  menu.popup({ window: win });
});

ipcMain.on('pet:event', (e, msg) => {
  const ev = logEvent(msg.type, msg.payload);
  if (msg.type === 'tap' && e.sender === win?.webContents) bond.earn('poke');
  if (msg.type === 'bubble-choice') {
    state.bubble = { visible: false, text: '' };
    // 长回复的「看全文」：全文塞进剪贴板，再把 DSH 窗口拉到前台
    if (msg.payload && msg.payload.act === 'full') {
      const full = lastReplyText;
      if (full) {
        try {
          clipboard.writeText(full);
        } catch {}
        const r = openDshGui();
        const tip = r && r.ok
          ? '全文已复制到剪贴板，DSH 也帮你打开了'
          : '全文已复制到剪贴板（没找到 DSH 窗口）';
        sendCmd('say', { text: tip, duration: 4000 }).catch(() => {});
      }
    }
  }
  if (win) win.webContents.send('pet:event-ack', ev.id);
});

ipcMain.handle('pet:get-info', () => ({
  port,
  events: events.slice(-20),
  state,
}));

ipcMain.on('pet:log', (e, msg) => {
  if (!DEBUG_LOG) return; // 只有设了 PET_DEBUG=1 才落盘调试日志
  try {
    fs.appendFileSync(path.join(DATA_DIR, 'renderer.log'), new Date().toISOString() + ' ' + msg + '\n');
  } catch {}
});

ipcMain.on('pet:open-panel', () => createPanel());
ipcMain.on('pet:close-panel', () => {
  if (panel && !panel.isDestroyed()) panel.close();
});
ipcMain.on('pet:close-compose', () => {
  if (compose && !compose.isDestroyed()) compose.close();
});
ipcMain.handle('pet:pick-workspaces', async () => {
  try {
    return await pickWorkspaces();
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:pick-open', async (e, workspaceId, text) => {
  try {
    return await pickOpen(workspaceId, text);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:pick-sessions', async () => {
  try {
    return await pickSessions();
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:dsh-select', (e, sessionId, workspaceId) => {
  rememberSession(String(sessionId || ''), String(workspaceId || ''));
  return { ok: true, sessionId: state.dshSession, workspaceId: state.dshWorkspace };
});
// 把当前会话钉成桌宠主会话：托盘说的话从此只进这一段。
ipcMain.handle('pet:dsh-main-set', (e, sessionId, workspaceId) => {
  const id = String(sessionId || state.dshSession || '');
  if (!id) return { ok: false, error: '还没选会话' };
  state.dshMainSession = id;
  state.dshMainWorkspace = String(workspaceId || state.dshWorkspace || '');
  saveConfig({ dshMainSession: state.dshMainSession, dshMainWorkspace: state.dshMainWorkspace });
  const persona = writePersona(id);
  return { ok: true, sessionId: id, workspaceId: state.dshMainWorkspace, persona };
});
ipcMain.handle('pet:dsh-main-clear', () => {
  state.dshMainSession = '';
  state.dshMainWorkspace = '';
  saveConfig({ dshMainSession: '', dshMainWorkspace: '' });
  return { ok: true };
});
ipcMain.handle('pet:dsh-main-open', async (e, text) => {
  try {
    return await openMainSession(state.dshMainWorkspace, text);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
// 人设词改了之后重写进主会话记忆，不用等下一轮
ipcMain.handle('pet:dsh-persona', () => {
  const id = String(state.dshMainSession || state.dshSession || '');
  if (!id) return { ok: false, error: '还没有会话' };
  return writePersona(id);
});
ipcMain.handle('pet:gui-open', () => openDshGui());
// 输入面板按内容自适应高度（展开 DSH 会话列表时会变高）
ipcMain.on('compose:fit', (e, height) => {
  if (!compose || compose.isDestroyed()) return;
  if (e.sender !== compose.webContents) return;
  const h = Math.round(Number(height));
  if (!Number.isFinite(h) || h < 60) return;
  const b = compose.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const next = Math.max(60, Math.min(Math.round(h), 460));
  if (Math.abs(next - b.height) < 2) return;
  let y = b.y;
  // 变高后底部溢出就向上顶，避免超出屏幕
  if (y + next > wa.y + wa.height - 8) y = Math.max(wa.y + 8, wa.y + wa.height - 8 - next);
  compose.setBounds({ x: b.x, y, width: b.width, height: next });
});
ipcMain.handle('pet:run-command', async (e, cmd) => {
  try {
    return { ok: true, result: await runCommand(cmd) };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
});
ipcMain.handle('pet:get-status', () => getStatus());
ipcMain.handle('pet:plugin-status', () => {
  try {
    return pluginStatus();
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:plugin-install', (e, mode, profile) => {
  try {
    return pluginInstall(mode, profile);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:plugin-uninstall', (e, profile) => {
  try {
    return pluginUninstall(profile);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// 把一行话送进 DSH。走 dsh-pet-link 的回环信箱，GUI 关着也能用。
ipcMain.handle('pet:dsh-say', async (e, text, opts) => {
  try {
    return await dshSay(text, opts || {});
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:dsh-state', async () => {
  try {
    return await dshState();
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// --------------------------------------------------------------- ai chat ----
// 用户自己填的 DeepSeek 官网 API Key：只存在 data/secret.json（本机、不进程序包），
// 任何地方都不回传完整 Key，也不写日志。
let aiHistory = [];
let memoryRevision = 0;
const bond = require('./bond').createBond(loadConfig, patch => {
  try { saveConfig(patch); }
  catch (error) {
    if (patch.whaleMemory) throw error;
    console.error('好感度暂时无法保存', error.message);
  }
});
ipcMain.handle('pet:bond', (e, op, text, enabled) => {
  if (e.sender !== panel?.webContents) throw Error('panel only');
  let reply;
  if (op === 'save') {
    bond.remember(text, enabled);
    memoryRevision++;
    aiHistory = [];
  }
  if (op === 'tips') saveConfig({ bondTips: !!enabled });
  if (op === 'pat' || op === 'gift') {
    const before = bond.state().score;
    bond.earn(op);
    schedule?.touch();
    const a = bond.state();
    const delta = a.score - before;
    const greeting = op === 'gift' ? ['谢谢你的小鱼！', '是我喜欢的小鱼！', '好耶，分你一半～', '你还记得我爱吃这个呀！', '收到啦，给你一颗小心心♡'][a.level - 1] : ['你好呀，轻一点哦。', '又见面啦，主人～', '嘿嘿，再摸一下嘛。', '好开心，你来啦！', '最喜欢和你待在一起啦♡'][a.level - 1];
    reply = greeting + (delta ? '　好感 +' + delta : '　这次不重复计分');
    if (!petBusy()) {
      const suffix = delta && loadConfig().bondTips !== false ? '  好感 +' + delta : '';
      sendCmd('say', { text: greeting + suffix, duration: 3200 }).catch(() => {});
    }
    applyEmotion(a.level === 5 ? '爱你' : op === 'gift' ? '开心' : '害羞', { interactive: true });
    if (a.level === 5 && loadConfig().emotionOn !== false) sendCmd('motion', { name: 'paopao' }).catch(() => {});
  }
  const mood = loadConfig().emotionOn === false ? '已关闭' :
    EMOTION_RULES.find(r => r.id === emotionLast)?.expr || '平静';
  return { a: bond.state(), mood, reply, tips: loadConfig().bondTips !== false, memory: op === 'read' ? undefined : bond.memory() };
});

function loadSecret() {
  try {
    return JSON.parse(fs.readFileSync(SECRET_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveSecret(patch) {
  const data = { ...loadSecret(), ...patch };
  try {
    if (!data.apiKey) {
      try {
        fs.unlinkSync(SECRET_PATH);
      } catch {}
      return data;
    }
    fs.writeFileSync(SECRET_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
  } catch (e) {
    console.error('save secret failed', e);
  }
  return data;
}

function maskKey(k) {
  const s = String(k || '');
  if (!s) return '';
  if (s.length <= 10) return '****';
  return s.slice(0, 3) + '…' + s.slice(-4);
}

const AI_SYSTEM =
  '你是「DS 鲸鱼娘」，一只住在用户电脑桌面上的鲸鱼女仆。说话软萌、口语化，称呼用户为「主人」，偶尔带一点点小傲娇。' +
  '每次回答控制在 60 字以内，不要用 Markdown、不要列点、不要写代码块。';

// 用户在面板里自定义的人设提示词，存在 config.json 的 aiPrompt 字段；为空则用默认。
function aiSystemPrompt() {
  const custom = String(loadConfig().aiPrompt || '').trim();
  return custom || AI_SYSTEM;
}

// ---------------------------------------------------------------- emotion ----
// 情绪反馈：从回复文本里嗅情绪，切表情（少数几条再配个动作）。
// 纯关键词匹配，不要求模型配合，所以 API 模式和 DSH 直连模式共用一套。
// 规则按顺序匹配，前面的是强情绪，命中即停。
const EMOTION_RULES = [
  { id: 'love', expr: '爱心眼', motion: null, re: /(爱你|喜欢你|亲亲|么么哒|心动|最喜欢主人)/ },
  { id: 'happy', expr: '开心兴奋', motion: 'paopao', re: /(哈哈|嘿嘿|好耶|太好了|开心|高兴|太棒|真棒|恭喜|搞定啦|完成了|搞定|成功了|通过|已发布|已修好|done|✅)/i },
  { id: 'cry', expr: '哭', motion: null, re: /(呜呜呜|呜呜|泪目|痛哭|哭了)/ },
  { id: 'sad', expr: '悲伤', motion: null, re: /(对不起|抱歉|难过|伤心|可惜|遗憾|失败|做不到|帮不上)/ },
  { id: 'angry', expr: '生气', motion: 'spray', re: /(生气|讨厌|气死|哼！|不许|别闹|警告)/ },
  { id: 'star', expr: '星星眼', motion: null, re: /(好厉害|太强了|真强|崇拜|哇+|惊呆了|amazing)/i },
  { id: 'shy', expr: '脸红', motion: null, re: /(害羞|不好意思|别说了|讨厌啦|脸红了)/ },
  { id: 'naughty', expr: '调皮', motion: null, re: /(才不|偏不|嘻嘻|逗你|开玩笑|就不)/ },
  { id: 'sleepy', expr: '闭眼口水', motion: null, re: /(好困|困了|想睡|睡觉|晚安|熬夜|打盹)/ },
  { id: 'dizzy', expr: '晕晕', motion: null, re: /(晕了|好晕|头大|搞不清|太乱了|一团乱)/ },
  { id: 'confuse', expr: '问号', motion: null, re: /(不知道|不清楚|不确定|没看懂|啥意思|为什么|为啥)/ },
  { id: 'sweat', expr: '流汗', motion: null, re: /(呃|这个嘛|有点难|尴尬|麻烦|不太好办)/ },
  { id: 'think', expr: '呆呆眼', motion: null, re: /(让我想想|我想想|思考一下|嗯…|emmm)/i },
];

let emotionAt = 0;
let emotionTimer = null;
let emotionLast = '';

function pickEmotion(text) {
  const s = String(text || '').trim();
  if (s.length < 2) return null;
  // 纯 ASCII 且偏长的大多是代码/日志，别把 if/else 当情绪
  if (s.length > 40 && /^[\x00-\x7F\s]*$/.test(s)) return null;
  for (const rule of EMOTION_RULES) if (rule.re.test(s)) return rule;
  return null;
}

// 不阻塞回复：拿到就发命令，到点自动收回。
function applyEmotion(text, opts) {
  if (loadConfig().emotionOn === false) return null;
  const rule = pickEmotion(text);
  if (!rule) return null;
  const now = Date.now();
  // 同一个情绪短时间重复触发会闪，1.5s 内同一条只算一次
  if (rule.id === emotionLast && now - emotionAt < 1500) return rule.id;
  if (emotionLast && emotionLast !== rule.id) {
    sendCmd('expression', { on: false, tag: 'emotion' }).catch(() => {});
  }
  if (!opts?.interactive && !opts?.preview && ['love', 'happy'].includes(rule.id)) bond.earn('joy');
  emotionLast = rule.id;
  emotionAt = now;
  sendCmd('expression', { names: [rule.expr], on: true, tag: 'emotion' }).catch(() => {});
  if (rule.motion) sendCmd('motion', { name: rule.motion }).catch(() => {});
  if (emotionTimer) clearTimeout(emotionTimer);
  const hold = (opts && opts.hold) || 4200;
  emotionTimer = setTimeout(() => {
    sendCmd('expression', { names: [rule.expr], on: false, tag: 'emotion' }).catch(() => {});
  }, hold);
  return rule.id;
}

function postJson(urlStr, body, headers, timeout = 40000) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      return resolve({ ok: false, error: 'bad url' });
    }
    const payload = JSON.stringify(body);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...headers,
        },
        timeout,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let data = null;
          try {
            data = raw ? JSON.parse(raw) : null;
          } catch {}
          const code = res.statusCode || 0;
          if (code >= 200 && code < 300) return resolve({ ok: true, data });
          let msg = (data && data.error && data.error.message) || raw.slice(0, 200) || 'HTTP ' + code;
          if (code === 401) msg = 'API Key 无效或已过期';
          else if (code === 402) msg = '账户余额不足';
          else if (code === 429) msg = '请求太频繁，稍等一下';
          resolve({ ok: false, error: msg, status: code });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ ok: false, error: String(e.message || e) }));
    req.write(payload);
    req.end();
  });
}

// ------------------------------------------------------------- dsh link ----
// 桌面宠物没法直接进 DSH：宿主的鉴权 cookie 只活在渲染进程里，/api 下的路由
// 一律要它。dsh-pet-link 插件在回环上另开了一个带口令的小信箱，这里读它的交接
// 文件（~/.dsh/pet-link.json）拿地址和口令，然后按口令调那几个接口。

function readHandoff() {
  try {
    const raw = fs.readFileSync(HANDOFF_PATH, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data.origin !== 'string' || typeof data.token !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

// 交接文件里的地址是宿主自己报的 origin，只接受回环，免得被改写后把口令送出去。
function handoffOrigin(handoff) {
  let u;
  try {
    u = new URL(handoff.origin);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname;
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  return loopback ? u : null;
}

function dshRequest(handoff, method, path, body, timeout = 8000) {
  return new Promise((resolve) => {
    const origin = handoffOrigin(handoff);
    if (!origin) return resolve({ ok: false, error: '交接文件里的地址不是回环地址' });
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {
      'x-pet-token': handoff.token,
      Accept: 'application/json',
    };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const mod = origin.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        hostname: origin.hostname,
        port: origin.port || (origin.protocol === 'https:' ? 443 : 80),
        path,
        method,
        headers,
        timeout,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let data = null;
          try {
            data = raw ? JSON.parse(raw) : null;
          } catch {}
          const code = res.statusCode || 0;
          if (code >= 200 && code < 300) return resolve({ ok: true, data });
          const msg = (data && data.error) || raw.slice(0, 200) || 'HTTP ' + code;
          resolve({ ok: false, error: msg, status: code });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ ok: false, error: String(e.message || e) }));
    if (payload) req.write(payload);
    req.end();
  });
}

// 桌宠记住自己开过的会话，后续输入都送进同一段对话，而不是每说一句开一个新会话。
function rememberSession(sessionId, workspaceId) {
  if (!sessionId) return;
  state.dshSession = String(sessionId);
  if (workspaceId) state.dshWorkspace = String(workspaceId);
  saveConfig({ dshSession: state.dshSession, dshWorkspace: state.dshWorkspace });
}

// ------------------------------------------------------------ 人设写入 ----
// 人设词写进会话记忆，而不是靠首条消息带：dsh-session-memory 每轮都从磁盘
// 重读并渲染进 system prompt，所以写一次就一直生效，重建会话时补写即可。
// 记忆文件结构见 dsh-session-memory/index.js：{ sessionId, entries, nextId }。
const PERSONA_MARK = '【桌宠人设】';
// 目录解析必须和 dsh-session-memory/index.js 一致，否则写进去插件读不到。桌宠是
// 独立进程，看不到 Host 的 DSH_PROFILE_DIR，所以 Host 那份由 dsh-pet-link 写进
// 交接文件（memoryDir）带过来。插件是旧版、或 DSH 还没重启时交接文件里没有这个
// 字段，就按 sessionId 去 ~/.dsh/profiles/*/session-memory 里找已有的那份——谁的
// 目录里已经有这个会话的文件，谁就是插件真正在读的目录。
function memoryDirFor(sessionId) {
  const handoff = readHandoff();
  if (handoff && typeof handoff.memoryDir === 'string' && handoff.memoryDir !== '') return handoff.memoryDir;
  if (process.env.DSH_SESSION_MEMORY_DIR) return process.env.DSH_SESSION_MEMORY_DIR;
  const base = process.env.DSH_PROFILE_DIR || path.join(app.getPath('home'), '.dsh');
  const name = String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_') + '.json';
  // 真实 DSH 跑在某个 profile 下，记忆就在 profiles/<名>/session-memory。先找已经有
  // 这个会话文件的目录；都没有（第一次写）就挑目录最近被动过的那个——运行中的那个
  // profile 才会持续写文件，其余是闲置的。
  try {
    const candidates = fs
      .readdirSync(path.join(base, 'profiles'))
      .map((dir) => path.join(base, 'profiles', dir, 'session-memory'));
    const hit = candidates.find((candidate) => fs.existsSync(path.join(candidate, name)));
    if (hit) return hit;
    let newest;
    let newestAt = -1;
    for (const candidate of candidates) {
      try {
        const at = fs.statSync(candidate).mtimeMs;
        if (at > newestAt) {
          newestAt = at;
          newest = candidate;
        }
      } catch {
        /* 这个 profile 还没建记忆目录 */
      }
    }
    if (newest !== undefined) return newest;
  } catch {
    /* 没有 profiles 目录，说明这是没分 profile 的安装 */
  }
  return path.join(base, 'session-memory');
}

function memoryFileOf(sessionId) {
  return path.join(memoryDirFor(sessionId), String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_') + '.json');
}

function readMemory(sessionId) {
  try {
    const parsed = JSON.parse(fs.readFileSync(memoryFileOf(sessionId), 'utf8'));
    if (!parsed || !Array.isArray(parsed.entries)) return { sessionId: String(sessionId), entries: [], nextId: 1 };
    return parsed;
  } catch {
    return { sessionId: String(sessionId), entries: [], nextId: 1 };
  }
}

// 人设条目固定一条：用标记识别，有就原地覆盖，没有就追加。这样反复调用不会堆积。
function writePersona(sessionId) {
  const persona = String(loadConfig().aiPrompt || '').trim() || AI_SYSTEM;
  const text = PERSONA_MARK + persona;
  const record = readMemory(sessionId);
  const hit = record.entries.find((e) => typeof e.text === 'string' && e.text.startsWith(PERSONA_MARK));
  if (hit) {
    if (hit.text === text) return { ok: true, changed: false };
    hit.text = text;
    hit.createdAt = new Date().toISOString();
  } else {
    const id = Number.isInteger(record.nextId) ? record.nextId : record.entries.length + 1;
    record.entries.push({ id, text, createdAt: new Date().toISOString() });
    record.nextId = id + 1;
  }
  try {
    fs.mkdirSync(memoryDirFor(sessionId), { recursive: true });
    const file = memoryFileOf(sessionId);
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(record, null, 2), 'utf8');
    fs.renameSync(temp, file);
    return { ok: true, changed: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function pickWorkspaces() {
  const handoff = readHandoff();
  if (!handoff) return { ok: false, error: 'DSH 没在运行，或 dsh-pet-link 插件没启用' };
  const r = await dshRequest(handoff, 'GET', '/pet-link/workspaces');
  if (!r.ok) return { ok: false, error: r.error || '取工作区失败' };
  return { ok: true, workspaces: (r.data && r.data.workspaces) || [] };
}

async function pickSessions() {
  const handoff = readHandoff();
  if (!handoff) return { ok: false, error: 'DSH 没在运行，或 dsh-pet-link 插件没启用' };
  const r = await dshRequest(handoff, 'GET', '/pet-link/sessions');
  if (!r.ok) return { ok: false, error: r.error || '取会话失败' };
  return { ok: true, sessions: (r.data && r.data.sessions) || [] };
}

// 开一个真正的新会话：在 Host 侧 create，不需要 GUI 开着。
async function pickOpen(workspaceId, text) {
  const handoff = readHandoff();
  if (!handoff) return { ok: false, error: 'DSH 没在运行，或 dsh-pet-link 插件没启用' };
  // 没指定工作区就自己挑一个：优先 default-workspace，其次第一个。
  let id = String(workspaceId || '');
  if (!id) {
    const list = await pickWorkspaces();
    if (!list.ok) return { ok: false, error: list.error };
    const all = list.workspaces || [];
    const hit = all.find((w) => w.title === 'default-workspace') || all[0];
    if (!hit) return { ok: false, error: 'DSH 里还没有工作区' };
    id = String(hit.id);
  }
  const body = { workspaceId: id, agentPreset: PICK_PRESET };
  const say = String(text || '').trim();
  if (say) body.text = say;
  const r = await dshRequest(handoff, 'POST', '/pet-link/open', body, 30000);
  if (!r.ok) {
    if (r.data && r.data.sessionId) rememberSession(r.data.sessionId, id);
    return { ok: false, error: r.error || '开新会话失败', sessionId: r.data && r.data.sessionId };
  }
  const sessionId = r.data && r.data.sessionId;
  rememberSession(sessionId, id);
  // 新会话立刻把桌宠人设写进它的会话记忆，下一轮就生效
  if (sessionId) writePersona(sessionId);
  const cursorBefore = r.data && Number.isFinite(r.data.cursorBefore) ? r.data.cursorBefore : null;
  return { ok: true, sessionId, sent: !!(r.data && r.data.sent), preset: r.data && r.data.preset, cursorBefore };
}

// 等 DSH 回话期间，桌宠按「她现在在干什么」换脸。
// 工具名 → 表情 / 进度条文案；匹配不上的走 default，别让脸一直空着。
const ACTIVITY_FACES = [
  { re: /^(read|glob|grep|list)/i, expr: '呆呆眼', label: '翻文件' },
  { re: /^(write|edit|apply_patch|create)/i, expr: '画笔', label: '改代码' },
  { re: /^(bash|pwsh|shell|exec|run)/i, expr: '流汗', label: '跑命令' },
  { re: /(search|fetch|http)/i, expr: '星星眼', label: '查资料' },
  { re: /^(subagent|task|workflow)/i, expr: '调皮', label: '叫帮手' },
  { re: /^(todo|plan)/i, expr: '呆呆眼', label: '排计划' },
];
const ACTIVITY_DEFAULT = { expr: '呆呆眼', label: '干活' };

function activityFace(name) {
  const n = String(name || '');
  if (!n) return ACTIVITY_DEFAULT;
  for (const rule of ACTIVITY_FACES) if (rule.re.test(n)) return rule;
  return ACTIVITY_DEFAULT;
}

// 每轮只让一个表情带 activity 标签，换脸前先收回上一张。
let activityExpr = '';

function setActivityExpr(name) {
  if (name === activityExpr) return;
  if (activityExpr) sendCmd('expression', { names: [activityExpr], on: false, tag: 'activity' }).catch(() => {});
  activityExpr = name || '';
  if (activityExpr) sendCmd('expression', { names: [activityExpr], on: true, tag: 'activity' }).catch(() => {});
}

function clearActivityExpr() {
  if (!activityExpr) return;
  sendCmd('expression', { names: [activityExpr], on: false, tag: 'activity' }).catch(() => {});
  activityExpr = '';
}

// 等 DSH 把这一轮说完，把回复推进气泡。
// 循环调用 /pet-link/reply：插件那边是「等到安静或超时」的语义，超时且没内容
// 就说明还在干活，继续下一轮，同时靠进度条文案告诉用户没死机。
let dshReplyToken = 0;
// 上一句被截断的完整回复，等用户点「看全文」时取用
let lastReplyText = '';

// 干活期间每 1.5 秒问一次「现在在跑什么」，把工具名翻成表情和进度条文案。
// 只读日志尾巴，不会让已经关掉的会话复活。
async function watchActivity(sessionId, token) {
  const handoff = readHandoff();
  if (!handoff) return;
  let seq = -1;
  let lastLabel = '';
  while (token === dshReplyToken) {
    const r = await dshRequest(handoff, 'POST', '/pet-link/activity', { sessionId, afterSeq: seq }, 8000);
    if (token !== dshReplyToken) return;
    if (!r.ok) {
      // 404/405 = 旧版插件没这个路由；安静退化成原来的样子，不报错吓人。
      if (r.status === 404 || r.status === 405) return;
      await new Promise((res) => setTimeout(res, 1500));
      continue;
    }
    const data = r.data || {};
    if (Number.isFinite(data.cursor)) seq = data.cursor;
    const latest = data.latest;
    if (latest) {
      if (latest.type === 'tool/call') {
        const face = activityFace(latest.name);
        setActivityExpr(face.expr);
        if (face.label !== lastLabel) {
          lastLabel = face.label;
          sendCmd('activity', { label: face.label }).catch(() => {});
        }
      } else if (latest.type === 'tool/result' && latest.isError) {
        setActivityExpr('哭');
        if (lastLabel !== '出错了') {
          lastLabel = '出错了';
          sendCmd('activity', { label: '出错了' }).catch(() => {});
        }
      } else if (latest.type === 'turn/end') {
        clearActivityExpr();
        return;
      }
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
}

async function watchDshReply(sessionId, afterSeq) {
  const token = ++dshReplyToken;
  const handoff = readHandoff();
  if (!handoff) return;
  const started = Date.now();
  const HARD_LIMIT = 10 * 60 * 1000;
  let seq = Number.isFinite(afterSeq) ? afterSeq : undefined;

  // 先点亮进度条，再开始等
  sendCmd('progress', { on: true, label: 'DSH' }).catch(() => {});
  // 同时在旁边盯着「现在在跑什么」，让脸跟着工具有变化
  watchActivity(sessionId, token);

  while (token === dshReplyToken && Date.now() - started < HARD_LIMIT) {
    const r = await dshRequest(handoff, 'POST', '/pet-link/reply', { sessionId, timeoutMs: 20000, afterSeq: seq }, 30000);
    if (token !== dshReplyToken) return;
    if (!r.ok) {
      sendCmd('progress', { on: false }).catch(() => {});
      clearActivityExpr();
      // 404/405 = 装的是旧版 dsh-pet-link（路由没注册，DSH 的 web server 对未注册路径
      // 一律回 405）。静默收工，别拿它当故障吓人。
      if (r.status === 404 || r.status === 405) return;
      sendCmd('say', { text: '连接断了：' + (r.error || '未知错误'), duration: 6000 }).catch(() => {});
      return;
    }
    const data = r.data || {};
    if (Number.isFinite(data.cursor)) seq = data.cursor;
    const msgs = Array.isArray(data.messages) ? data.messages : [];
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    const text = last && last.text ? String(last.text).trim() : '';
    if (text) {
      sendCmd('progress', { on: false }).catch(() => {});
      clearActivityExpr();
      // 直连模式 DSH 常输出长文；气泡只留前 50 字，另外给一个「看全文」入口，
      // 点了直接把全文复制到剪贴板，再顺手把 DSH 窗口拉到前台。
      const long = text.length > 50;
      const shown = long ? text.slice(0, 50).replace(/\s+$/, '') + '…' : text;
      lastReplyText = long ? text : '';
      speak(text, 'ai');
      applyEmotion(shown);
      const choices = long ? [{ label: '看全文', act: 'full' }] : [];
      sendCmd('say', {
        text: shown,
        duration: Math.min(30000, 6000 + shown.length * 60),
        choices,
      }).catch(() => {});
      return;
    }
    if (data.reason === 'input-required') {
      sendCmd('progress', { on: false }).catch(() => {});
      clearActivityExpr();
      sendCmd('say', { text: '这边等你点一下确认……', duration: 0 }).catch(() => {});
      return;
    }
  }
  if (token === dshReplyToken) sendCmd('progress', { on: false }).catch(() => {});
  clearActivityExpr();
}

// 往已有会话补一句；没有会话就先按配置的工作区开一个。
async function dshSay(text, opts) {
  const result = await sendDshMessage(text, opts);
  if (result?.ok) bond.earn('dsh');
  return result;
}

async function sendDshMessage(text, opts) {
  const value = String(text || '').trim();
  if (!value) return { ok: false, error: 'empty text' };
  const handoff = readHandoff();
  if (!handoff) return { ok: false, error: 'DSH 没在运行，或 dsh-pet-link 插件没启用' };

  // 配了主会话就只认它：托盘说的话永远进这一段，不跟 GUI 当前会话走。
  const main = String(state.dshMainSession || '');
  const wanted = String((opts && opts.sessionId) || main || state.dshSession || '');
  if (wanted) {
    const r = await dshRequest(handoff, 'POST', '/pet-link/say', { text: value, sessionId: wanted }, 30000);
    if (r.ok) {
      const cursorBefore = r.data && Number.isFinite(r.data.cursorBefore) ? r.data.cursorBefore : null;
      if (!(opts && opts.noReply)) watchDshReply(wanted, cursorBefore);
      return { ok: true, sessionId: wanted, reused: true, main: !!main, cursorBefore };
    }
    // 主会话失效就重开一个，别让桌宠一直报错
    if (r.status !== 404 && r.status !== 500) return { ok: false, error: r.error || '发送失败' };
    if (main && !(opts && opts.sessionId)) {
      const wsId = String(state.dshMainWorkspace || state.dshWorkspace || '');
      const again = await openMainSession(wsId, value);
      if (!again.ok) return { ok: false, error: again.error };
      if (!(opts && opts.noReply)) watchDshReply(again.sessionId, again.cursorBefore);
      return { ok: true, sessionId: again.sessionId, created: true, main: true, rebuilt: true };
    }
  }

  let workspaceId = String((opts && opts.workspaceId) || state.dshWorkspace || '');
  if (!workspaceId) {
    const list = await pickWorkspaces();
    if (!list.ok) return { ok: false, error: list.error };
    const hit = (list.workspaces || []).find((w) => w.title === 'default-workspace') || (list.workspaces || [])[0];
    if (!hit) return { ok: false, error: 'DSH 里还没有工作区' };
    workspaceId = hit.id;
  }
  const opened = await pickOpen(workspaceId, value);
  if (!opened.ok) return { ok: false, error: opened.error };
  if (!(opts && opts.noReply)) watchDshReply(opened.sessionId, opened.cursorBefore);
  return { ok: true, sessionId: opened.sessionId, created: true, cursorBefore: opened.cursorBefore };
}

// 开（或重开）桌宠主会话：建会话 → 记住 → 把人设写进会话记忆。
async function openMainSession(workspaceId, text) {
  const handoff = readHandoff();
  if (!handoff) return { ok: false, error: 'DSH 没在运行，或 dsh-pet-link 插件没启用' };
  let id = String(workspaceId || '');
  if (!id) {
    const list = await pickWorkspaces();
    if (!list.ok) return { ok: false, error: list.error };
    const hit = (list.workspaces || []).find((w) => w.title === 'default-workspace') || (list.workspaces || [])[0];
    if (!hit) return { ok: false, error: 'DSH 里还没有工作区' };
    id = String(hit.id);
  }
  const body = { workspaceId: id, agentPreset: PICK_PRESET };
  const say = String(text || '').trim();
  if (say) body.text = say;
  const r = await dshRequest(handoff, 'POST', '/pet-link/open', body, 30000);
  if (!r.ok) return { ok: false, error: r.error || '开新会话失败' };
  const sessionId = r.data && r.data.sessionId;
  if (!sessionId) return { ok: false, error: 'DSH 没返回 sessionId' };
  state.dshMainSession = String(sessionId);
  state.dshMainWorkspace = id;
  state.dshSession = String(sessionId);
  state.dshWorkspace = id;
  saveConfig({
    dshMainSession: state.dshMainSession,
    dshMainWorkspace: id,
    dshSession: state.dshSession,
    dshWorkspace: id,
  });
  const persona = writePersona(sessionId);
  const cursorBefore = r.data && Number.isFinite(r.data.cursorBefore) ? r.data.cursorBefore : null;
  return { ok: true, sessionId, workspaceId: id, persona, cursorBefore };
}

// 从桌宠里把 DSH 桌面版拉起来（用户点了「打开 DSH 界面」）
function openDshGui() {
  const candidates = [
    path.join(path.dirname(process.execPath), 'DeepSeek Harness.exe'),
    path.join(app.getPath('localAppData'), 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe'),
  ];
  for (const exe of candidates) {
    try {
      if (fs.existsSync(exe)) {
        spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
        return { ok: true, exe };
      }
    } catch {}
  }
  return { ok: false, error: '没找到 DSH 桌面版，请手动打开' };
}

// 给 DSH 模式子页面用的一次性汇总：插件是否在、有哪些工作区/会话。
async function dshState() {
  const handoff = readHandoff();
  if (!handoff) {
    return { ok: true, connected: false, error: 'DSH 没在运行，或 dsh-pet-link 插件没启用' };
  }
  const ping = await dshRequest(handoff, 'GET', '/pet-link/ping', undefined, 4000);
  if (!ping.ok) return { ok: true, connected: false, error: ping.error || '插件没响应' };
  const ws = await pickWorkspaces();
  const ss = await pickSessions();
  return {
    ok: true,
    connected: true,
    version: (ping.data && ping.data.version) || '',
    expectVersion: bundledPluginVersion(),
    canCreate: !!(ping.data && ping.data.canCreate),
    workspaces: ws.ok ? ws.workspaces : [],
    sessions: ss.ok ? ss.sessions : [],
    activeSession: state.dshSession || '',
    activeWorkspace: state.dshWorkspace || '',
    mainSession: state.dshMainSession || '',
    mainWorkspace: state.dshMainWorkspace || '',
    persona: String(loadConfig().aiPrompt || '').trim() ? 'custom' : 'default',
  };
}

// --------------------------------------------------- dsh plugin installer ----
// 「编辑」键要靠 DSH 侧的 dsh-pet-link 插件才能开新会话。插件源随发布包放在
// vendor/dsh-pet-link 下，这里负责把它装进用户的 DSH profile。两种装法：
//   复制 = 把文件拷进 node_modules，独立稳定，卸载桌宠不影响；
//   链接 = 建 junction 指回 vendor，改插件源码即时生效，但依赖桌宠目录存在。
const DSH_HOME = path.join(app.getPath('home'), '.dsh');
const PLUGIN_NAME = 'dsh-pet-link';
const PLUGIN_SRC = path.join(APP_DIR, 'vendor', PLUGIN_NAME);
// 随包发的插件版本，供面板判断「DSH 里跑的是不是旧版」。读不到就当空串。
function bundledPluginVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PLUGIN_SRC, 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
}
// 两个插件一起装：pet-link 负责收发，session-memory 负责人设每轮注入。
const PLUGINS = [
  { name: 'dsh-pet-link', src: path.join(APP_DIR, 'vendor', 'dsh-pet-link'), required: true },
  { name: 'dsh-session-memory', src: path.join(APP_DIR, 'vendor', 'dsh-session-memory'), required: false },
];

// lstat 才能看穿 junction（existsSync 对断链返回 false）
function pathKind(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink() ? 'link' : 'dir';
  } catch {
    return null;
  }
}

function profileDirs() {
  const root = path.join(DSH_HOME, 'profiles');
  let names = [];
  try {
    names = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, dir: path.join(root, name), pkg: path.join(root, name, 'package.json') }))
    .filter((p) => fs.existsSync(p.pkg));
}

function readProfilePkg(p) {
  try {
    return JSON.parse(fs.readFileSync(p.pkg, 'utf8'));
  } catch {
    return {};
  }
}

function pluginStatus() {
  const srcExists = fs.existsSync(path.join(PLUGIN_SRC, 'index.js'));
  const profiles = profileDirs().map((p) => {
    const pkg = readProfilePkg(p);
    const dest = path.join(p.dir, 'node_modules', PLUGIN_NAME);
    const kind = pathKind(dest);
    const bundles = (pkg.dsh && pkg.dsh.profile && pkg.dsh.profile.bundles) || [];
    // 记忆插件单独判一遍，面板要能分别显示两个插件的状态
    const memDest = path.join(p.dir, 'node_modules', 'dsh-session-memory');
    const memKind = pathKind(memDest);
    return {
      name: p.name,
      dir: p.dir,
      installed: kind !== null,
      mode: kind === 'link' ? 'link' : kind === 'dir' ? 'copy' : null,
      listed: bundles.includes(PLUGIN_NAME),
      dep: (pkg.dependencies && pkg.dependencies[PLUGIN_NAME]) || '',
      memoryInstalled: memKind !== null,
      memoryMode: memKind === 'link' ? 'link' : memKind === 'dir' ? 'copy' : null,
      memoryListed: bundles.includes('dsh-session-memory'),
      memorySrcExists: fs.existsSync(path.join(APP_DIR, 'vendor', 'dsh-session-memory', 'index.js')),
    };
  });
  return { ok: true, src: PLUGIN_SRC, srcExists, profiles };
}

function pluginInstall(mode, profileName) {
  const want = mode === 'link' ? 'link' : 'copy';
  if (!fs.existsSync(path.join(PLUGIN_SRC, 'index.js'))) {
    return { ok: false, error: '发布包里没带插件源（vendor\\dsh-pet-link 缺失）' };
  }
  const list = profileDirs();
  const target = list.find((p) => p.name === profileName) || list.find((p) => p.name === 'desktop') || list[0];
  if (!target) return { ok: false, error: '没找到 DSH profile（~/.dsh/profiles/*）' };

  const nm = path.join(target.dir, 'node_modules');
  fs.mkdirSync(nm, { recursive: true });

  // 两个插件一起装：pet-link 必装，session-memory 有源才装（缺了只是人设不生效）
  const done = [];
  for (const pl of PLUGINS) {
    if (!fs.existsSync(path.join(pl.src, 'index.js'))) {
      if (pl.required) return { ok: false, error: '发布包里没带插件源（vendor\\' + pl.name + ' 缺失）' };
      continue;
    }
    const dest = path.join(nm, pl.name);
    // 清掉旧版本：junction 必须 unlink，实体目录才 rm
    try {
      const old = pathKind(dest);
      if (old === 'link') fs.unlinkSync(dest);
      else if (old === 'dir') fs.rmSync(dest, { recursive: true, force: true });
    } catch (e) {
      return { ok: false, error: '清理旧版本失败（' + pl.name + '）：' + String((e && e.message) || e) };
    }
    try {
      if (want === 'link') fs.symlinkSync(pl.src, dest, 'junction');
      else fs.cpSync(pl.src, dest, { recursive: true });
    } catch (e) {
      return { ok: false, error: '写入失败（' + pl.name + '）：' + String((e && e.message) || e) };
    }
    done.push(pl.name);
  }

  // 登记到 profile 的 dependencies + bundles（DSH 只认 bundles 里列出的）
  try {
    const pkg = readProfilePkg(target);
    pkg.dependencies = pkg.dependencies || {};
    pkg.dsh = pkg.dsh || {};
    pkg.dsh.profile = pkg.dsh.profile || {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles || [];
    for (const name of done) {
      const src = (PLUGINS.find((p) => p.name === name) || {}).src || PLUGIN_SRC;
      pkg.dependencies[name] = (want === 'link' ? 'link:' : 'file:') + src.replace(/\\/g, '/');
      if (!pkg.dsh.profile.bundles.includes(name)) pkg.dsh.profile.bundles.push(name);
    }
    fs.writeFileSync(target.pkg, JSON.stringify(pkg, null, 2) + '\n');
  } catch (e) {
    return { ok: false, error: '改 profile\\package.json 失败：' + String((e && e.message) || e) };
  }

  return { ok: true, mode: want, profile: target.name, dir: path.join(nm, PLUGIN_NAME), installed: done, needsRestart: true };
}

function pluginUninstall(profileName) {
  const list = profileDirs();
  const target = list.find((p) => p.name === profileName) || list.find((p) => p.name === 'desktop') || list[0];
  if (!target) return { ok: false, error: '没找到 DSH profile（~/.dsh/profiles/*）' };

  const nm = path.join(target.dir, 'node_modules');
  const pkg0 = readProfilePkg(target);
  const dep0 = pkg0.dependencies || {};
  const b0 = (pkg0.dsh && pkg0.dsh.profile && pkg0.dsh.profile.bundles) || [];
  const present = PLUGINS.filter((pl) => pathKind(path.join(nm, pl.name)) !== null || dep0[pl.name] || b0.includes(pl.name));
  if (!present.length) return { ok: false, error: '本来就没装' };

  // 1) 删掉 node_modules 里的插件本体：junction 只能 unlink，实体目录才 rm
  const removed = [];
  for (const pl of present) {
    const dest = path.join(nm, pl.name);
    const kind = pathKind(dest);
    try {
      if (kind === 'link') fs.unlinkSync(dest);
      else if (kind === 'dir') fs.rmSync(dest, { recursive: true, force: true });
      removed.push(pl.name);
    } catch (e) {
      return { ok: false, error: '删除插件目录失败（' + pl.name + '）：' + String((e && e.message) || e) };
    }
  }

  // 2) 从 dependencies 和 bundles 里摘掉
  try {
    const pkg = readProfilePkg(target);
    if (pkg.dependencies) {
      for (const pl of present) delete pkg.dependencies[pl.name];
    }
    const bundles = pkg.dsh && pkg.dsh.profile && pkg.dsh.profile.bundles;
    if (Array.isArray(bundles)) {
      const names = present.map((p) => p.name);
      pkg.dsh.profile.bundles = bundles.filter((b) => !names.includes(b));
    }
    fs.writeFileSync(target.pkg, JSON.stringify(pkg, null, 2) + '\n');
  } catch (e) {
    return { ok: false, error: '改 profile\\package.json 失败：' + String((e && e.message) || e) };
  }

  return { ok: true, profile: target.name, needsRestart: true };
}

async function aiChat(text) {
  const sec = loadSecret();
  const key = sec.apiKey;
  if (!key) return { ok: false, error: '还没填 API Key（在面板「AI 对话」里粘贴后保存）' };
  const value = String(text || '').trim();
  if (!value) return { ok: false, error: 'empty text' };

  const revision = memoryRevision;
  const messages = [{ role: 'system', content: aiSystemPrompt() + bond.prompt() }, ...aiHistory.slice(-10), { role: 'user', content: value }];
  const r = await postJson(
    (sec.baseUrl || 'https://api.deepseek.com') + '/chat/completions',
    { model: sec.model || 'deepseek-chat', messages, temperature: 1.1, max_tokens: 300, stream: false },
    { Authorization: 'Bearer ' + key }
  );
  if (!r.ok) return r;
  const reply =
    r.data && r.data.choices && r.data.choices[0] && r.data.choices[0].message
      ? String(r.data.choices[0].message.content || '').trim()
      : '';
  if (!reply) return { ok: false, error: '模型没有返回内容' };
  bond.earn('ai');
  if (revision === memoryRevision) aiHistory.push({ role: 'user', content: value }, { role: 'assistant', content: reply });
  if (aiHistory.length > 20) aiHistory = aiHistory.slice(-20);
  const emotion = applyEmotion(reply);
  return { ok: true, reply, model: sec.model || 'deepseek-chat', emotion };
}

ipcMain.handle('pet:ai-status', () => {
  const sec = loadSecret();
  return {
    hasKey: !!sec.apiKey,
    masked: maskKey(sec.apiKey),
    model: sec.model || 'deepseek-chat',
    baseUrl: sec.baseUrl || 'https://api.deepseek.com',
  };
});

ipcMain.handle('pet:ai-set-key', (e, raw) => {
  const key = String(raw || '').trim();
  if (!key) return { ok: false, error: '空的 Key' };
  if (key.length < 16 || !/^sk-[A-Za-z0-9_-]+$/.test(key)) return { ok: false, error: '格式不对，DeepSeek 的 Key 一般是 sk- 开头' };
  saveSecret({ apiKey: key });
  aiHistory = [];
  return { ok: true, masked: maskKey(key) };
});

ipcMain.handle('pet:ai-clear-key', () => {
  const sec = loadSecret();
  saveSecret({ apiKey: '' });
  aiHistory = [];
  return { ok: true, had: !!sec.apiKey };
});

ipcMain.handle('pet:ai-say', async (e, text) => {
  const r = await aiChat(text);
  if (r.ok) speak(r.reply, 'ai');
  if (r.ok) sendCmd('say', { text: r.reply, duration: 15000 }).catch(() => {});
  return r;
});

ipcMain.handle('pet:ai-prompt', () => {  const custom = String(loadConfig().aiPrompt || '');
  return { custom, default: AI_SYSTEM, active: aiSystemPrompt() };
});

ipcMain.handle('pet:ai-prompt-set', (e, raw) => {
  let value = String(raw === undefined || raw === null ? '' : raw).trim();
  if (value.length > 4000) return { ok: false, error: '太长了（上限 4000 字）' };
  // 内容与默认人设一致时视为“没自定义”，避免把默认文本固化成 custom
  if (value === AI_SYSTEM.trim()) value = '';
  saveConfig({ aiPrompt: value });
  aiHistory = [];
  return { ok: true, custom: value, active: aiSystemPrompt() };
});

ipcMain.handle('pet:emotion-get', () => ({ on: loadConfig().emotionOn !== false }));ipcMain.handle('pet:emotion-set', (e, on) => {
  const enabled = !!on;
  saveConfig({ emotionOn: enabled });
  if (!enabled) {
    emotionLast = '';
    if (emotionTimer) clearTimeout(emotionTimer);
    sendCmd('expression', { names: [], on: false, tag: 'emotion', clear: false }).catch(() => {});
  }
  return { ok: true, on: enabled };
});

setInterval(() => {
  if (win && win.isVisible() && ready && !dragTimer) {
    const cursor = screen.getCursorScreenPoint();
    win.webContents.send('pet:cursor', cursor);
    peekTick(cursor);
  }
}, 80);

// --------------------------------------------------------------- schedule ----
// 她自己的作息：时段状态、整点报时、久坐提醒、随机小动作。
// 只在没别的事打扰她时说话，避免和用户对话、DSH 回复、进度条抢气泡。
let schedule = null;

function petBusy() {
  if (!ready) return true;
  if (state.bubble && state.bubble.visible) return true;
  if (progressOn) return true;
  return false;
}

function initSchedule() {
  schedule = createSchedule({
    sendCmd,
    loadCfg: loadConfig,
    saveCfg: saveConfig,
    isBusy: () => petBusy() || !win?.isVisible() || peekHidden || timer.kind === 'focus',
    level: () => bond.state().level,
  });
  schedule.start();
}

// --------------------------------------------------------------- updater ----
// 自动更新：不碰 GitHub API（匿名配额会被耗尽），只走 release 资产的固定 URL。
let updater = null;

function initUpdater() {
  updater = createUpdater({
    appDir: path.dirname(app.getPath('exe')),
    dataDir: DATA_DIR,
    exePath: app.getPath('exe'),
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    log: (m) => {
      if (DEBUG_LOG) console.log(m);
    },
    onState: (s) => {
      if (panel && !panel.isDestroyed()) {
        try {
          panel.webContents.send('update:state', s);
        } catch {}
      }
    },
  });
  // 启动 30 秒后静默查一次，之后每 6 小时
  setTimeout(() => {
    updater.startAuto(6 * 3600 * 1000);
    updater.check({ silent: true }).catch(() => {});
  }, 30000);
}

// -------------------------------------------------------------- hotkeys ----
// 三类快捷键：motion 播动作 / expr 切表情 / ui 切面板分页
const DEFAULT_HOTKEYS = {
  // 动作
  'motion:idle': 'CommandOrControl+Alt+1',
  'motion:aidale': 'CommandOrControl+Alt+2',
  'motion:paopao': 'CommandOrControl+Alt+3',
  'motion:spray': 'CommandOrControl+Alt+4',
  'motion:open': 'CommandOrControl+Alt+5',
  'motion:ketchup': 'CommandOrControl+Alt+6',
  'motion:selfie': 'CommandOrControl+Alt+7',
  'motion:selfie_quick': 'CommandOrControl+Alt+8',
  // 面板分页
  'ui:chat': 'CommandOrControl+Alt+Q',
  'ui:expr': 'CommandOrControl+Alt+W',
  'ui:motion': 'CommandOrControl+Alt+D',
  'ui:settings': 'CommandOrControl+Alt+R',
  // 常用表情
  'expr:星星眼': 'CommandOrControl+Alt+Z',
  'expr:爱心眼': 'CommandOrControl+Alt+X',
  'expr:生气': 'CommandOrControl+Alt+K',
  'expr:脸红': 'CommandOrControl+Alt+V',
  'expr:哭': 'CommandOrControl+Alt+B',
  'expr:问号': 'CommandOrControl+Alt+N',
};

const activeHotkeys = new Map(); // accel -> hotkey id
let hotkeyFailures = [];

function hotkeyConfig() {
  const hk = loadConfig().hotkeys || {};
  return { enabled: hk.enabled !== false, map: { ...DEFAULT_HOTKEYS, ...(hk.map || {}) } };
}

function saveHotkeyConfig(patch) {
  const next = { ...hotkeyConfig(), ...patch };
  saveConfig({ hotkeys: next });
  return next;
}

function normalizeAccel(acc) {
  const parts = String(acc || '')
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return '';
  const mods = [];
  const KEYMAP = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', '+': 'Plus' };
  let key = parts.pop();
  key = KEYMAP[key] || key;
  if (/^[a-z]$/i.test(key)) key = key.toUpperCase();
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'ctrl' || l === 'control' || l === 'commandorcontrol' || l === 'cmdorctrl') mods.push('CommandOrControl');
    else if (l === 'alt') mods.push('Alt');
    else if (l === 'shift') mods.push('Shift');
    else if (l === 'super' || l === 'meta' || l === 'win') mods.push('Super');
    else return null;
  }
  const uniq = [...new Set(mods)];
  if (!uniq.length && !/^F\d{1,2}$/i.test(key)) return null;
  return [...uniq, key].join('+');
}

function applyHotkeys() {
  for (const acc of activeHotkeys.keys()) {
    try {
      globalShortcut.unregister(acc);
    } catch {}
  }
  activeHotkeys.clear();
  const cfg = hotkeyConfig();
  hotkeyFailures = [];
  if (cfg.enabled) {
    for (const [id, acc] of Object.entries(cfg.map)) {
      if (!acc) continue;
      let ok = false;
      try {
        ok = globalShortcut.register(acc, () => {
          runHotkey(id).catch(() => {});
          logEvent('hotkey', { id, acc });
        });
      } catch (e) {
        ok = false;
      }
      if (ok) activeHotkeys.set(acc, id);
      else hotkeyFailures.push({ id, acc });
    }
  }
  return hotkeyStatus();
}

// 按 id 前缀分发：motion: 播动作，expr: 切表情，ui: 开面板并切页
async function runHotkey(id) {
  const s = String(id || '');
  const idx = s.indexOf(':');
  const kind = idx < 0 ? 'motion' : s.slice(0, idx);
  const name = idx < 0 ? s : s.slice(idx + 1);
  if (kind === 'motion') {
    await sendCmd('motion', { name });
    return;
  }
  if (kind === 'expr') {
    const active = state.active || [];
    const on = !active.includes(name);
    await sendCmd('expression', { names: [name], on });
    return;
  }
  if (kind === 'ui') {
    createPanel();
    if (panel && !panel.isDestroyed()) panel.webContents.send('panel:tab', name);
    return;
  }
}

function hotkeyStatus() {
  const cfg = hotkeyConfig();
  return {
    enabled: cfg.enabled,
    map: cfg.map,
    defaults: DEFAULT_HOTKEYS,
    registered: [...activeHotkeys.keys()],
    failures: hotkeyFailures,
  };
}

ipcMain.handle('pet:version', () => app.getVersion());

function setHotkeysEnabled(enabled) {
  saveHotkeyConfig({ enabled: !!enabled });
  return applyHotkeys();
}

function bindHotkey(id, acc) {
  const m = String(id || '');
  if (!m) throw new Error('no hotkey id');
  const norm = acc ? normalizeAccel(acc) : '';
  if (acc && !norm) throw new Error('组合键要带 Ctrl / Alt / Shift，或 F1~F12');
  const cfg = hotkeyConfig();
  const map = { ...cfg.map };
  if (!norm) delete map[m];
  else map[m] = norm;
  saveHotkeyConfig({ map: { ...DEFAULT_HOTKEYS, ...map } });
  const st = applyHotkeys();
  if (norm) {
    const dup = Object.entries(st.map).filter(([k, v]) => v === norm && k !== m);
    if (dup.length) throw new Error(norm + ' 已经被「' + dup[0][0] + '」占用');
  }
  return st;
}

function resetHotkeys() {
  saveHotkeyConfig({ enabled: true, map: { ...DEFAULT_HOTKEYS } });
  return applyHotkeys();
}

ipcMain.handle('pet:autolaunch', () => ({ on: isAutoLaunch() }));
ipcMain.handle('pet:autolaunch-set', (e, on) => ({ on: setAutoLaunch(!!on) && isAutoLaunch() }));

ipcMain.handle('pet:schedule', () => (schedule ? schedule.status() : null));
    ipcMain.handle('pet:schedule-set', (e, patch) => (schedule ? schedule.apply(patch || {}) : null));
    ipcMain.handle('pet:hotkeys', () => hotkeyStatus());
ipcMain.handle('pet:hotkeys-set', (e, enabled) => setHotkeysEnabled(enabled));
ipcMain.handle('pet:hotkeys-bind', (e, motion, acc) => {
  try {
    return { ...bindHotkey(motion, acc), ok: true };
  } catch (err) {
    return { ok: false, error: String(err.message || err), ...hotkeyStatus() };
  }
});
ipcMain.handle('pet:hotkeys-reset', () => ({ ...resetHotkeys(), ok: true }));
ipcMain.handle('pet:update-status', () => (updater ? updater.status() : null));
ipcMain.handle('pet:update-check', async () => {
  if (!updater) return { ok: false, error: 'updater not ready' };
  return await updater.check({ silent: false });
});
ipcMain.handle('pet:update-prepare', async () => {
  if (!updater) return { ok: false, error: 'updater not ready' };
  try {
    const r = await updater.prepare();
    return { ok: true, mode: r.mode, version: r.version };
  } catch (e) {
    return { ok: false, error: friendlyError(e) };
  }
});
ipcMain.handle('pet:update-apply', async () => {
  if (!updater) return { ok: false, error: 'updater not ready' };
  const prep = updater.pending();
  if (!prep) return { ok: false, error: '还没有准备好的更新包' };
  if (prep.mode === 'full') {
    // exe 被自己占用，只能交给 explorer 起的 bat 在退出后覆盖
    updater.relaunchViaBat(prep);
    setTimeout(() => app.quit(), 400);
    return { ok: true, restarting: true };
  }
  try {
    updater.applyNow(prep);
  } catch (e) {
    return { ok: false, error: friendlyError(e) };
  }
  updater.relaunchAfterQuit();
  setTimeout(() => app.quit(), 400);
  return { ok: true, restarting: true };
});

// ---------------------------------------------------------------- commands ----
async function sendClick(wc, x, y) {
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  await new Promise((r) => setTimeout(r, 40));
  wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  await new Promise((r) => setTimeout(r, 60));
  wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
}

async function runCommand(cmd) {
  const action = String(cmd.action || cmd.do || '').toLowerCase();
  if (!action) throw new Error('missing action');

  // 用户主动说话就重置久坐计时
  if (schedule && ['say', 'dsh-say', 'ai', 'chat', 'poke'].includes(action)) schedule.touch();

  switch (action) {
    case 'say': {
      const text = cmd.text == null ? '' : String(cmd.text);
      const r = await sendCmd('say', {
        text,
        duration: cmd.duration ?? 6000,
        choices: cmd.choices || [],
      });
      if (text.trim()) bond.earn('say');
      speak(text, 'bubble');
      return { ...r, said: text };
    }
    case 'dsh-say': {
      return await dshSay(String(cmd.text || ''), { sessionId: cmd.sessionId, noReply: !!cmd.noReply });
    }
    case 'progress': {
      const on = cmd.on !== false;
      progressOn = on;
      const r = await sendCmd('progress', { on, label: cmd.label == null ? '' : String(cmd.label) });
      return r;
    }
    case 'update-status': {
      if (!updater) throw new Error('updater not ready');
      return updater.status();
    }
    case 'update-check': {
      if (!updater) throw new Error('updater not ready');
      return await updater.check({ silent: false });
    }
    case 'update-prepare': {
      if (!updater) throw new Error('updater not ready');
      const r = await updater.prepare();
      return { ok: true, mode: r.mode, version: r.version, ready: true };
    }
    case 'update-apply': {
      if (!updater) throw new Error('updater not ready');
      const prep = updater.pending();
      if (!prep) throw new Error('还没有准备好的更新包');
      if (prep.mode === 'full') {
        updater.relaunchViaBat(prep);
        setTimeout(() => app.quit(), 400);
        return { ok: true, restarting: true };
      }
      updater.applyNow(prep);
      updater.relaunchAfterQuit();
      setTimeout(() => app.quit(), 400);
      return { ok: true, restarting: true };
    }
    case 'schedule': {
      if (!schedule) throw new Error('schedule not ready');
      if (cmd.set) return schedule.apply(cmd.set);
      return schedule.status();
    }
    case 'schedule-set': {
      if (!schedule) throw new Error('schedule not ready');
      return schedule.apply(cmd);
    }
    case 'expression':
    case 'expr': {      const names = cmd.names || (cmd.name != null ? [cmd.name] : []);
      const on = cmd.on === undefined ? (cmd.toggle === undefined ? true : cmd.toggle) : cmd.on;
      const r = await sendCmd('expression', { names, on, clear: !!cmd.clear });
      return r;
    }
    case 'autolaunch': {
      return { on: isAutoLaunch() };
    }
    case 'autolaunch-set': {
      const r = setAutoLaunch(!!cmd.on);
      return { on: isAutoLaunch(), ok: !!r, detail: r };
    }
    case 'random-expression': {
      return await sendCmd('random-expression', {});
    }
    case 'clear':
    case 'reset':
    case 'stop':
    case 'stopall': {
      const r = await sendCmd('reset', {});
      return r;
    }
    case 'resetall':
    case 'initial': {
      // reload the renderer: model, expressions, motions, bubble and gaze all
      // go back to exactly how they look right after launch.
      // Window size and position are intentionally left untouched.
      state.active = [];
      state.bubble = { visible: false, text: '' };
      if (win) {
        ready = false;
        win.loadFile(path.join(__dirname, 'index.html'), { query: { silent: '1' } });
        for (let i = 0; i < 50 && !ready; i++) await new Promise((r) => setTimeout(r, 50));
      }
      return { reset: true, ready, window: win ? win.getBounds() : null };
    }
    case 'motion':
    case 'play': {
      const r = await sendCmd('motion', { name: cmd.name || cmd.id, index: cmd.index });
      return r;
    }
    case 'affection': return bond.state();
    case 'poke': {
      const r = await sendCmd('poke', {});
      bond.earn('poke');
      return r;
    }
    case 'click': {
      if (!win) throw new Error('no window');
      const x = Math.round(Number(cmd.x));
      const y = Math.round(Number(cmd.y));
      if (!isFinite(x) || !isFinite(y)) throw new Error('click needs x,y');
      await sendClick(win.webContents, x, y);
      return { clicked: [x, y] };
    }
    case 'panel-type': {
      if (!panel || panel.isDestroyed()) throw new Error('panel is not open');
      panel.webContents.insertText(String(cmd.text || ''));
      return { typed: String(cmd.text || '').length };
    }
    case 'panel-key': {
      if (!panel || panel.isDestroyed()) throw new Error('panel is not open');
      const keyCode = String(cmd.key || '');
      const modifiers = Array.isArray(cmd.modifiers) ? cmd.modifiers : [];
      if (!keyCode) throw new Error('panel-key needs key');
      panel.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      await new Promise((r) => setTimeout(r, 60));
      panel.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      return { key: keyCode, modifiers };
    }
    case 'compose-click': {
      if (!compose || compose.isDestroyed()) throw new Error('compose is not open');
      const x = Math.round(Number(cmd.x));
      const y = Math.round(Number(cmd.y));
      if (!isFinite(x) || !isFinite(y)) throw new Error('compose-click needs x,y');
      await sendClick(compose.webContents, x, y);
      return { clicked: [x, y], target: 'compose' };
    }
    case 'panel-click': {
      if (!panel || panel.isDestroyed()) throw new Error('panel is not open');
      const x = Math.round(Number(cmd.x));
      const y = Math.round(Number(cmd.y));
      if (!isFinite(x) || !isFinite(y)) throw new Error('panel-click needs x,y');
      await sendClick(panel.webContents, x, y);
      return { clicked: [x, y], target: 'panel' };
    }
    case 'look': {
      const r = await sendCmd('look', { x: cmd.x, y: cmd.y, hold: cmd.hold ?? 4000, reset: !!cmd.reset });
      return r;
    }
    case 'move': {
      let x = cmd.x;
      let y = cmd.y;
      if (cmd.corner === 'bottom-right' || cmd.corner === 'right') {
        const b = win.getBounds();
        const wa = workArea(b);
        x = wa.x + wa.width - b.width - 24;
        y = wa.y + wa.height - b.height - 8;
      } else if (cmd.corner === 'bottom-left' || cmd.corner === 'left') {
        const b = win.getBounds();
        const wa = workArea(b);
        x = wa.x + 24;
        y = wa.y + wa.height - b.height - 8;
      } else if (cmd.corner === 'center') {
        const b = win.getBounds();
        const wa = workArea(b);
        x = wa.x + Math.round((wa.width - b.width) / 2);
        y = wa.y + wa.height - b.height - 8;
      }
      if (x == null || y == null) throw new Error('move needs x,y or corner');
      moveTo(Number(x), Number(y), cmd.smooth !== false);
      return { x: Number(x), y: Number(y) };
    }
    case 'scale': {
      return await applyScale(Number(cmd.value || cmd.scale || 1));
    }
    case 'zoom': {
      const cur = win.getBounds();
      const curVal = cur.width / DEFAULT_SIZE.width;
      const step = Number(cmd.step || 0.05);
      return await applyScale(curVal + step, { anchor: cmd.anchor });
    }
    case 'show': {
      if (win) {
        win.showInactive();
        win.setAlwaysOnTop(true, 'floating');
      }
      return { visible: true };
    }
    case 'hide': {
      if (win) win.hide();
      return { visible: false };
    }
    case 'layer': {
      return applyLayer(String(cmd.mode || cmd.layer || 'top'));
    }
    case 'opacity': {
      return applyOpacity(cmd.value);
    }
    case 'clickthrough': {
      const r = applyClickThrough(cmd.on !== false);
      // 穿透时她本来就不该自己动；如果已经躲出去了，先推回来再穿透
      if (state.clickThrough) cancelPeek(true);
      else schedulePeek();
      return r;
    }
    case 'peek': {
      const on = cmd.on !== false;
      saveConfig({ peekOn: on });
      if (!on) cancelPeek(true);
      else schedulePeek();
      return { peekOn: on };
    }
    case 'window-mode': {
      // 一次性设置窗口层次 + 透明度 + 穿透
      const out = {};
      if (cmd.mode || cmd.layer) Object.assign(out, applyLayer(String(cmd.mode || cmd.layer)));
      if (cmd.opacity != null) Object.assign(out, applyOpacity(cmd.opacity));
      if (cmd.clickThrough != null) Object.assign(out, applyClickThrough(!!cmd.clickThrough));
      return out;
    }
    case 'status': {
      return getStatus();
    }
    case 'inspect': {
      return await sendCmd('inspect', {});
    }
    case 'emotion': {
      if (cmd.text != null) {
        const id = applyEmotion(String(cmd.text), { hold: cmd.hold, preview: true });
        return { emotion: id, on: loadConfig().emotionOn !== false };
      }
      return { on: loadConfig().emotionOn !== false, rules: EMOTION_RULES.map((r) => r.id) };
    }
    case 'ai':
    case 'chat': {
      const r = await aiChat(String(cmd.text || ''));
      if (!r.ok) throw new Error(r.error);
      speak(r.reply, 'ai');
      await sendCmd('say', { text: r.reply, duration: 15000 }).catch(() => {});
      return { reply: r.reply, model: r.model };
    }
    case 'ai-status': {
      const sec = loadSecret();
      return {
        hasKey: !!sec.apiKey,
        masked: maskKey(sec.apiKey),
        model: sec.model || 'deepseek-chat',
        secretPath: SECRET_PATH,
        exists: fs.existsSync(SECRET_PATH),
      };
    }
    case 'exec': {
      return await sendCmd(cmd.name, cmd.payload || {});
    }
    case 'reload': {
      if (win) win.webContents.reload();
      return { reloading: true };
    }
    case 'panel': {
      createPanel(cmd.mode);
      return { panel: true };
    }
    case 'edit-dialog':
    case 'edit': {
      createCompose(cmd.mode || 'pet');
      return { compose: true };
    }
    case 'traykeys': {
      const on = cmd.on === undefined ? true : !!cmd.on;
      const r = await sendCmd('traykeys', { on });
      state.trayKeys = on;
      saveConfig({ trayKeys: on });
      return { ...r, enabled: on };
    }
    case 'hotkeys': {
      return hotkeyStatus();
    }
    case 'hotkeys-set': {
      return setHotkeysEnabled(cmd.on !== false);
    }
    case 'hotkey': {
      return bindHotkey(cmd.motion || cmd.name, cmd.acc === undefined ? cmd.key : cmd.acc);
    }
    case 'hotkeys-reset': {
      return resetHotkeys();
    }
    case 'panel-close': {
      if (panel && !panel.isDestroyed()) panel.close();
      return { panel: false };
    }
    case 'panel-inspect': {
      if (!panel || panel.isDestroyed()) throw new Error('panel is not open');
      return await panel.webContents.executeJavaScript(`(() => {
        const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
        return { input: rect('#textPet'), send: rect('#sendPet'), inputDsh: rect('#textDsh'), sendDsh: rect('#sendDsh'), inputAi: rect('#textAi'), sendAi: rect('#sendAi'), modeBtns: [...document.querySelectorAll('.mode-btn')].map((b) => ({ mode: b.dataset.mode, on: b.classList.contains('active'), r: (() => { const x = b.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.top), Math.round(x.width), Math.round(x.height)]; })() })), modePane: (() => { const p = document.querySelector('.mode-pane.active'); return p ? p.dataset.modepane : null; })(), plUninstall: rect('#plUninstall'), scale: rect('#scale'), opacity: rect('#opacity'), opacityVal: (document.getElementById('opacityVal') || {}).textContent, autoSwitch: rect('#autoSwitch'), autoOn: (document.getElementById('autoSwitch') || {}).getAttribute && document.getElementById('autoSwitch').getAttribute('aria-checked'), autoHint: (document.getElementById('autoHint') || {}).textContent, schSwitch: rect('#schSwitch'), chimeSwitch: rect('#chimeSwitch'), sitSwitch: rect('#sitSwitch'), idleSwitch: rect('#idleSwitch'), schHint: (document.getElementById('schHint') || {}).textContent, layerSwitch: rect('#layerSwitch'), layerOn: (document.getElementById('layerSwitch') || {}).getAttribute && document.getElementById('layerSwitch').getAttribute('aria-checked'), ctSwitch: rect('#ctSwitch'), ctOn: (document.getElementById('ctSwitch') || {}).getAttribute && document.getElementById('ctSwitch').getAttribute('aria-checked'), plCopy: rect('#plCopy'), plLink: rect('#plLink'), plInstall: rect('#plInstall'), plMsg: (document.getElementById('plMsg') || {}).textContent, plState: (document.getElementById('plState') || {}).textContent, mainHint: (document.getElementById('mainHint') || {}).textContent, personaMsg: (document.getElementById('personaMsg') || {}).textContent, sessMain: rect('#sessMain'), wsRows: [...document.querySelectorAll('#wsList .ws-row')].map((r) => ({ t: r.textContent, on: r.classList.contains('on'), r: (() => { const x = r.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.top), Math.round(x.width), Math.round(x.height)]; })() })), inner: [innerWidth, innerHeight], screen: [window.screenX, window.screenY], focused: document.activeElement && document.activeElement.id, panelAPI: Object.keys(window.panel || {}), aiState: (document.getElementById('aiState') || {}).textContent, hint: (document.getElementById('hint') || {}).textContent };
      })()`);
    }
    case 'quit':
    case 'exit': {
      setTimeout(() => app.quit(), 200);
      return { quitting: true };
    }
    default:
      throw new Error('unknown action: ' + action);
  }
}

function getStatus() {  const b = win ? win.getBounds() : null;
  return {
    ok: true,
    ready,
    port,
    window: b,
    expressions: state.expressions,
    motions: state.motions,
    activeExpressions: state.active,
    bubble: state.bubble,
    trayKeys: state.trayKeys,
    layer: state.layer,
    opacity: state.opacity,
    clickThrough: state.clickThrough,
    peekOn: peekEnabled(),
    peek: { side: peekSide, hidden: peekHidden, pending: !!peekTimer },
    schedule: schedule ? schedule.status() : null,
    hotkeys: (() => {
      const hs = hotkeyStatus();
      return { enabled: hs.enabled, registered: hs.registered.length, failures: hs.failures };
    })(),
    events: events.slice(-10),
    pid: process.pid,
    uptime: Math.round(process.uptime()),
  };
}

// ------------------------------------------------------------------ http ----
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function tokenOk(req) {
  const got = req.headers['x-pet-token'];
  if (typeof got !== 'string' || got.length !== API_TOKEN.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(API_TOKEN));
  } catch {
    return false;
  }
}

// 只允许把截图写进 data 目录下的 .png，挡住 ../ 之类的路径穿越
function shotFileName(raw) {
  let name = path.basename(String(raw || 'shot.png'));
  name = name.replace(/[^A-Za-z0-9._-]/g, '_');
  if (!name || name === '.' || name === '..') name = 'shot.png';
  if (!/\.png$/i.test(name)) name += '.png';
  return name;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) reject(new Error('body too large'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function startServer(preferredPort) {
  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'OPTIONS') {
        // 不给任何 CORS 放行头：网页发起的跨域 preflight 会被浏览器拒绝
        res.writeHead(204);
        return res.end();
      }

      if (!tokenOk(req)) return json(res, 401, { ok: false, error: 'missing or invalid token' });

      if (url.pathname === '/' && req.method === 'GET') {
        return json(res, 200, {
          name: 'DS Whale Pet',
          endpoints: {
            'GET /status': 'pet state',
            'GET /events?since=N': 'recent interaction events',
            'POST /cmd': 'send command, e.g. {"action":"say","text":"..."}',
            'GET /shot': 'capture the pet window to data/shot.png',
          },
          actions: ['say', 'expression', 'motion', 'move', 'scale', 'zoom', 'look', 'poke', 'reset', 'random-expression', 'autolaunch', 'autolaunch-set', 'show', 'hide', 'status', 'reload', 'quit'],
        });
      }

      if (url.pathname === '/status' && req.method === 'GET') {
        return json(res, 200, getStatus());
      }

      if (url.pathname === '/shot' && req.method === 'GET') {
        const tv = url.searchParams.get('target');
    const target = tv === 'panel' ? panel : tv === 'compose' ? compose : win;
        if (!target || target.isDestroyed()) return json(res, 503, { ok: false, error: 'no window' });
        const image = await target.capturePage();
        const file = path.join(DATA_DIR, shotFileName(url.searchParams.get('file')));
        fs.writeFileSync(file, image.toPNG());
        return json(res, 200, { ok: true, path: file, size: image.getSize() });
      }

      if (url.pathname === '/events' && req.method === 'GET') {
        const since = Number(url.searchParams.get('since') || 0);
        return json(res, 200, { ok: true, events: events.filter((e) => e.id > since), last: eventSeq });
      }

      if (url.pathname === '/cmd' && req.method === 'POST') {
        const raw = await readBody(req);
        let body;
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          return json(res, 400, { ok: false, error: 'invalid JSON' });
        }
        const cmds = Array.isArray(body) ? body : [body];
        const results = [];
        for (const c of cmds) {
          try {
            results.push({ ok: true, result: await runCommand(c) });
          } catch (err) {
            results.push({ ok: false, error: String(err.message || err) });
          }
        }
        return json(res, 200, Array.isArray(body) ? { ok: true, results } : results[0]);
      }

      json(res, 404, { ok: false, error: 'not found' });
    } catch (e) {
      json(res, 500, { ok: false, error: String(e.message || e) });
    }
  });

  const tryListen = (p, attempts) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && attempts > 0) {
        server.removeAllListeners('error');
        tryListen(p + 1, attempts - 1);
      } else {
        console.error('http server error', err);
      }
    });
    server.listen(p, '127.0.0.1', () => {
      port = p;
      console.log('pet api listening on http://127.0.0.1:' + p);
      writePortFile();
    });
  };
  tryListen(preferredPort || 17321, 20);
}

function writePortFile() {
  try {
    fs.writeFileSync(
      PORT_FILE,
      JSON.stringify({ port, pid: process.pid, token: API_TOKEN, updated: new Date().toISOString(), ready }, null, 2),
      { mode: 0o600 }
    );
  } catch (e) {
    console.error('write port file', e);
  }
}

// ------------------------------------------------------------------ tray ----
function createTray() {
  let img = nativeImage.createFromPath(ICON_PATH);
  if (!img.isEmpty()) img = img.resize({ width: 32, height: 32 });
  tray = new Tray(img);
  tray.setToolTip('DS Whale Pet');
  const menu = Menu.buildFromTemplate([
    { label: '控制面板', click: () => createPanel() },
    { label: '显示 / 隐藏', click: () => (win && win.isVisible() ? win.hide() : win && win.showInactive()) },
    {
      label: '回到右下角',
      click: () => {
        const b = win.getBounds();
        const wa = workArea(b);
        moveTo(wa.x + wa.width - b.width - 24, wa.y + wa.height - b.height - 8, true);
      },
    },
    { label: '清除表情', click: () => sendCmd('reset', {}).catch(() => {}) },
    { type: 'separator' },
    { label: '开机自启', type: 'checkbox', checked: isAutoLaunch(), click: (it) => setAutoLaunch(it.checked) },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => (win && win.isVisible() ? win.hide() : win && win.showInactive()));
}

// ------------------------------------------------------------------- app ----
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) win.showInactive();
  });

  app.whenReady().then(() => {
    createWindow();
    createTray();
    startServer(17321);
    globalShortcut.register('CommandOrControl+Alt+P', () => {
      if (!win) return;
      if (win.isVisible()) win.hide();
      else win.showInactive();
    });
    globalShortcut.register('CommandOrControl+Alt+O', () => togglePanel());
    applyHotkeys();
    initSchedule();
    initUpdater();
  });

  app.on('will-quit', () => {
    if (schedule) schedule.stop();
    if (updater) updater.stopAuto();
    globalShortcut.unregisterAll();
  });

  app.on('before-quit', () => {
    quitting = true;
    endDrag();
    if (panel && !panel.isDestroyed()) panel.destroy();
    if (compose && !compose.isDestroyed()) compose.destroy();
    if (server) server.close();
    try {
      fs.writeFileSync(PORT_FILE, JSON.stringify({ port: 0, pid: process.pid, ready: false }, null, 2));
    } catch {}
  });
}
const plans = {
  focus: [25, '专注', '专注完成！伸个懒腰，看看远处吧。'],
  rest: [5, '休息', '休息结束啦，准备好再出发了吗？'],
  water: [45, '喝水', '到喝水时间啦，陪我一起补点水吧。']
};
let timer = {}, tick;
function updateTimer(op) {
  const now = Date.now();
  if (timer.end && timer.end <= now) {
    const message = plans[timer.kind][2];
    timer = {message};
    clearInterval(tick);
    const until = now + 60000;
    function remind() {
      if (timer.message !== message || Date.now() > until) return;
      if (petBusy()) return setTimeout(remind, 1000);
      sendCmd('say', { text: message, duration: 12000 }).catch(() => {});
    }
    remind();
  }
  if (!timer.kind && Object.hasOwn(plans, op)) {
    const [minutes, label] = plans[op];
    const total = minutes * 60000;
    timer = {kind: op, label, total, end: now + total};
    tick = setInterval(() => updateTimer(), 500);
  } else if (op === 'pause' && timer.end) {
    timer.left = timer.end - now;
    timer.end = 0;
  } else if (op === 'resume' && timer.kind && !timer.end) {
    timer.end = now + timer.left;
  } else if (op === 'cancel') {
    clearInterval(tick);
    timer = {};
  }
  return {...timer};
}
ipcMain.handle('whale:timer', (_, op) => updateTimer(op));
