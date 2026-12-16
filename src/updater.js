'use strict';
// 自动更新：不依赖 GitHub API（匿名配额会被耗尽），只走 release 资产的固定 URL。
//   https://github.com/<repo>/releases/latest/download/update.json
//   https://github.com/<repo>/releases/latest/download/<asset>
// 两者都是 302 跳转到真实资产，能跟随便拿，不需要 token、不受限流影响。
//
// 两种更新包：
//   app  —— 只含 resources\app（src/assets/vendor），约 1~2 MB，覆盖式替换
//   full —— 整个安装目录（含 exe/dll），100+ MB，仅在 Electron 运行时变化时使用
// 判据是 exe 的 sha256 前 16 位：与清单里的 runtime 一致说明运行时没变，可以只换 app。

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const tls = require('tls');
const crypto = require('crypto');
const { spawn, spawnSync, execSync } = require('child_process');

const REPO = 'sunniop/ds-whale-pet';
// PET_UPDATE_BASE 只给本地测试用（指向一个本地 http 目录即可），发布版不设就走 GitHub。
const ASSET_BASE = process.env.PET_UPDATE_BASE || 'https://github.com/' + REPO + '/releases/latest/download/';
const MANIFEST_URL = ASSET_BASE + 'update.json';

const PHASE = {
  idle: 'idle',
  checking: 'checking',
  latest: 'latest',
  available: 'available',
  downloading: 'downloading',
  verifying: 'verifying',
  ready: 'ready',
  error: 'error',
};

function cmpVersion(a, b) {
  const parse = v => String(v || '0').split('+')[0].split(/-(.*)/);
  const [av, preA] = parse(a);
  const [bv, preB] = parse(b);
  const pa = av.split('.').map(Number);
  const pb = bv.split('.').map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  if (preA === preB) return 0;
  if (!preA || !preB) return preA ? -1 : 1;
  return preA.localeCompare(preB, 'en', { numeric: true });
}

// Node 的网络错误对用户没有意义（AggregateError / ECONNRESET / ENOTFOUND），
// 统一翻成一句能看懂的话；非网络错误原样返回。
const NET_CODES = ['ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'EPIPE', 'ESOCKETTIMEDOUT'];
function friendlyError(e) {
  const msg = String((e && e.message) || e || '');
  const code = (e && e.code) || (msg.match(/^(E[A-Z_]+)$/) || [])[1] || '';
  const hitCode = NET_CODES.indexOf(code) >= 0 || NET_CODES.some((c) => msg.indexOf(c) >= 0);
  if (msg === 'AggregateError' || msg === 'network' || hitCode) {
    return '网络连接失败，请检查网络后重试';
  }
  if (/timed? ?out/i.test(msg)) return '连接超时，请重试';
  if (/too many redirects/i.test(msg)) return '下载地址异常，请稍后重试';
  return msg;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

// Node 的 https 不读系统代理，Electron 主进程也不走 Chromium 的代理设置，
// 所以开了 VPN/代理的机器上会直接 ETIMEDOUT。这里自己探测并走 CONNECT 隧道。
let _proxyCache = null;
let _proxyCacheAt = 0;

function parseProxy(str) {
  if (!str) return null;
  let s = String(str).trim();
  if (!s) return null;
  // "http=host:port;https=host:port" 这种形式，优先 https 段
  if (s.indexOf('=') >= 0) {
    const m = {};
    for (const p of s.split(';')) {
      const t = p.trim();
      const i = t.indexOf('=');
      if (i > 0) m[t.slice(0, i).toLowerCase()] = t.slice(i + 1);
    }
    s = m.https || m.http || m.socks || '';
    if (!s) return null;
  }
  s = s.replace(/^[a-z0-9]+:\/\//i, '');
  const i = s.lastIndexOf(':');
  if (i <= 0) return null;
  const host = s.slice(0, i).replace(/^\[|\]$/g, '');
  const port = parseInt(s.slice(i + 1), 10);
  if (!host || !port) return null;
  return { host, port };
}

function readSystemProxy() {
  if (process.platform !== 'win32') return null;
  const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  try {
    const on = execSync('reg query "' + KEY + '" /v ProxyEnable', {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000,
    });
    if (!/0x1\s*$/m.test(on.trim())) return null;
    const sv = execSync('reg query "' + KEY + '" /v ProxyServer', {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000,
    });
    const m = sv.match(/ProxyServer\s+REG_SZ\s+(.+)/);
    return m ? parseProxy(m[1]) : null;
  } catch (e) {
    return null;
  }
}

function getProxy() {
  const now = Date.now();
  if (_proxyCache !== null && now - _proxyCacheAt < 60000) return _proxyCache;
  const env =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy;
  _proxyCache = parseProxy(env) || readSystemProxy();
  _proxyCacheAt = now;
  return _proxyCache;
}

// 本地/内网地址永远直连（PET_UPDATE_BASE 指向本地测试服务时不能被代理吃掉）
function isLocalHost(host) {
  const h = String(host || '').replace(/^\[|\]$/g, '');
  if (/^(localhost|::1|0\.0\.0\.0)$/i.test(h)) return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

// 通过 HTTP 代理建 CONNECT 隧道，再在隧道上跑 TLS
function tunnelRequest(u, proxy, opts, onRes, onErr) {
  const target = u.hostname + ':' + (u.port || 443);
  const req = http.request({
    host: proxy.host,
    port: proxy.port,
    method: 'CONNECT',
    path: target,
    headers: { Host: target, 'User-Agent': 'dsh-pet-updater' },
    timeout: 15000,
  });
  req.on('connect', (res, socket) => {
    if ((res.statusCode || 0) !== 200) {
      socket.destroy();
      return onErr(new Error('proxy CONNECT ' + res.statusCode));
    }
    const tun = tls.connect({ socket, servername: u.hostname }, () => {
      const r = https.request(Object.assign({}, opts, { createConnection: () => tun }), onRes);
      r.on('timeout', () => r.destroy(new Error('timeout')));
      r.on('error', onErr);
      r.end();
    });
    tun.on('error', onErr);
  });
  req.on('timeout', () => req.destroy(new Error('proxy timeout')));
  req.on('error', onErr);
  req.end();
}

// 手动跟随 302：release 资产会跳到 release-assets.githubusercontent.com 的签名地址
function openUrl(urlStr, ua, redirects = 6) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      return reject(new Error('bad url'));
    }
    const isHttps = u.protocol !== 'http:';
    const opts = {
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      headers: { 'User-Agent': ua, Accept: '*/*' },
      timeout: 30000,
    };

    const onRes = (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('too many redirects'));
        let next;
        try {
          next = new URL(res.headers.location, urlStr).toString();
        } catch (e) {
          return reject(new Error('bad redirect'));
        }
        return resolve(openUrl(next, ua, redirects - 1));
      }
      if (code !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + code));
      }
      resolve(res);
    };

    const proxy = isLocalHost(u.hostname) ? null : getProxy();
    if (proxy && isHttps) return tunnelRequest(u, proxy, opts, onRes, reject);

    const mod = isHttps ? https : http;
    const req = mod.get(opts, onRes);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function downloadTo(url, dest, ua, onProgress) {
  return new Promise(async (resolve, reject) => {
    let res;
    try {
      res = await openUrl(url, ua);
    } catch (e) {
      return reject(e);
    }
    const total = Number(res.headers['content-length'] || 0);
    const tmp = dest + '.part';
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
    } catch (e) {
      res.resume();
      return reject(e);
    }
    const out = fs.createWriteStream(tmp);
    let got = 0;
    let last = 0;
    res.on('data', (c) => {
      got += c.length;
      const now = Date.now();
      if (onProgress && (now - last > 150 || got === total)) {
        last = now;
        onProgress(got, total);
      }
    });
    res.on('error', (e) => {
      out.destroy();
      reject(e);
    });
    out.on('error', reject);
    out.on('finish', () => {
      try {
        fs.renameSync(tmp, dest);
      } catch (e) {
        return reject(e);
      }
      resolve({ bytes: got, total });
    });
    res.pipe(out);
  });
}

// Windows 10+ 自带 bsdtar，能直接解 zip，不用引第三方依赖
function unzip(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    try {
      fs.mkdirSync(destDir, { recursive: true });
    } catch (e) {
      return reject(e);
    }
    const p = spawn('tar', ['-xf', zipPath, '-C', destDir], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (c) => (err += c.toString()));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) return resolve();
      reject(new Error('解压失败: ' + (err.trim().slice(0, 160) || 'tar exit ' + code)));
    });
  });
}

// 解出来的东西可能多一层目录（全量包是 DS鲸鱼娘桌宠\，增量包是 app 内容本身）
function locateRoot(dir, marker) {
  if (fs.existsSync(path.join(dir, marker))) return dir;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return null;
  }
  const dirs = entries.filter((e) => e.isDirectory());
  if (dirs.length === 1) {
    const sub = path.join(dir, dirs[0].name);
    if (fs.existsSync(path.join(sub, marker))) return sub;
  }
  return null;
}

function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {}
}

function createUpdater(ctx) {
  const {
    appDir, // 安装目录（exe 所在）
    dataDir, // 运行时数据目录
    exePath, // 当前 exe
    version, // 当前版本
    isPackaged,
    onState,
    log,
  } = ctx;

  const UPDATE_DIR = path.join(dataDir, 'update');
  let state = { phase: PHASE.idle, current: version, latest: '', notes: '', error: '', progress: null, manifest: null };
  let timer = null;
  let inflight = false;
  let runtimeHash = '';
  let prepared = null;

  function setState(patch) {
    state = { ...state, ...patch };
    try {
      if (onState) onState({ ...state, current: version, packaged: !!isPackaged });
    } catch {}
  }

  function note(msg) {
    try {
      if (log) log('[update] ' + msg);
    } catch {}
  }

  async function exeRuntimeHash() {
    if (runtimeHash) return runtimeHash;
    try {
      const h = await sha256File(exePath);
      runtimeHash = h.slice(0, 16);
      return runtimeHash;
    } catch (e) {
      return '';
    }
  }

  async function fetchManifest() {
    const ua = 'ds-whale-pet/' + version;
    const res = await openUrl(MANIFEST_URL, ua);
    const chunks = [];
    await new Promise((resolve, reject) => {
      res.on('data', (c) => chunks.push(c));
      res.on('end', resolve);
      res.on('error', reject);
    });
    const raw = Buffer.concat(chunks).toString('utf8');
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      throw new Error('版本清单格式不对');
    }
    if (!data || !data.version) throw new Error('版本清单缺少 version');
    return data;
  }

  async function check(opts = {}) {
    if (inflight) return { ok: false, error: '正在检查中' };
    inflight = true;
    setState({ phase: PHASE.checking, error: '', progress: null });
    try {
      const m = await fetchManifest();
      const newer = cmpVersion(m.version, version) > 0;
      setState({
        phase: newer ? PHASE.available : PHASE.latest,
        latest: m.version,
        notes: String(m.notes || ''),
        manifest: m,
      });
      note('manifest ' + m.version + ' (local ' + version + ') -> ' + (newer ? 'available' : 'latest'));
      return { ok: true, newer, version: m.version, notes: m.notes || '', silent: !!opts.silent };
    } catch (e) {
      const msg = friendlyError(e);
      setState({ phase: PHASE.error, error: msg });
      note('check failed: ' + (e.message || e));
      return { ok: false, error: msg };
    } finally {
      inflight = false;
    }
  }

  // 决定这次走增量还是全量
  async function pickPackage(m) {
    const local = await exeRuntimeHash();
    const remote = String(m.runtime || '');
    if (m.app && (!remote || !local || remote === local)) return { mode: 'app', info: m.app };
    if (m.full) return { mode: 'full', info: m.full };
    if (m.app) return { mode: 'app', info: m.app };
    throw new Error('清单里没有可用的更新包');
  }

  async function download(pkg, onProgress) {
    const info = pkg.info || {};
    if (!info.name) throw new Error('更新包没有文件名');
    const dest = path.join(UPDATE_DIR, info.name);
    if (fs.existsSync(dest) && info.sha256) {
      const h = await sha256File(dest);
      if (h === String(info.sha256).toLowerCase()) {
        note('reuse cached ' + info.name);
        return dest;
      }
    }
    const url = ASSET_BASE + encodeURIComponent(info.name);
    note('download ' + url);
    await downloadTo(url, dest, 'ds-whale-pet/' + version, (got, total) => {
      const pct = total ? Math.min(100, Math.round((got / total) * 100)) : null;
      setState({ progress: { got, total, pct } });
      if (onProgress) onProgress(got, total);
    });
    return dest;
  }

  // 下载 + 校验 + 解压到暂存目录，返回 { mode, stageRoot }
  async function prepare() {
    if (!isPackaged) throw new Error('开发模式下不支持自动更新');
    const m = state.manifest || (await fetchManifest());
    if (cmpVersion(m.version, version) <= 0) throw new Error('已经是最新版本');
    const pkg = await pickPackage(m);
    setState({ phase: PHASE.downloading, error: '', progress: { got: 0, total: pkg.info.size || 0, pct: 0 } });
    const zip = await download(pkg);
    setState({ phase: PHASE.verifying });
    const want = String(pkg.info.sha256 || '').toLowerCase();
    if (want) {
      const got = await sha256File(zip);
      if (got !== want) {
        rmrf(zip);
        throw new Error('校验失败，文件可能下载不完整');
      }
    }
    const stageDir = path.join(UPDATE_DIR, 'stage-' + m.version);
    rmrf(stageDir);
    await unzip(zip, stageDir);
    const marker = pkg.mode === 'app' ? 'package.json' : path.basename(exePath);
    const root = locateRoot(stageDir, marker);
    if (!root) throw new Error('更新包内容不完整');
    setState({ phase: PHASE.ready, progress: null });
    prepared = { mode: pkg.mode, stageRoot: root, version: m.version };
    return prepared;
  }

  function pending() {
    return prepared;
  }

  // 直接就地覆盖，不需要外部脚本等本进程退出。
  // 实测 Electron 不会独占锁 resources\app 里的文件（只有 exe/dll 被锁），
  // 所以运行中 robocopy /MIR 能成功；覆盖完成后由调用方重启进程。
  // 注意：不能用 detached:true 拉起 powershell —— 这台机器上 detached 进程会立刻
  // 消失且脚本一次都不执行（见 20261210-桌宠更新模块/probe-spawn*.js）。
  function applyNow(prepared) {
    const src = prepared.stageRoot;
    const dst = prepared.mode === 'app' ? path.join(appDir, 'resources', 'app') : appDir;
    note('apply start ' + src + ' -> ' + dst);

    const r = spawnSync('robocopy', [src, dst, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/R:2', '/W:1'], {
      windowsHide: true,
      encoding: 'utf8',
    });
    if (r.error) {
      note('apply failed: ' + r.error.message);
      throw new Error('覆盖失败：' + r.error.message);
    }
    // robocopy: 0-7 都是成功（1=有复制，2=有删除，3=两者都有）
    if (r.status >= 8) {
      note('apply failed: robocopy exit ' + r.status);
      throw new Error('覆盖失败（robocopy ' + r.status + '）');
    }
    note('apply done, robocopy exit ' + r.status);
    rmrf(src);
    return { dst };
  }

  // 重启：Electron 自带的 app.relaunch() 在退出后重新拉起自己，不需要外部脚本。
  // 全量更新会替换 exe，那种情况交给调用方走 explorer 启动的 bat（见 relaunchViaBat）。
  function relaunchAfterQuit() {
    const { app } = require('electron');
    app.relaunch();
    note('app.relaunch queued');
  }

  // 全量更新：exe 被自己占用无法覆盖，写一个 bat 由 explorer 拉起（explorer 起的进程
  // 不属于本进程的子进程，能撑过本进程退出）。
  function relaunchViaBat(prepared) {
    const bat = path.join(UPDATE_DIR, 'apply.bat');
    const lines = [
      '@echo off',
      'chcp 65001 >nul',
      'timeout /t 2 /nobreak >nul',
      'robocopy "' + prepared.stageRoot + '" "' + appDir + '" /MIR /NFL /NDL /NJH /NJS /R:2 /W:1 >nul',
      'start "" "' + exePath + '"',
      'rmdir /s /q "' + prepared.stageRoot + '" 2>nul',
      'del "%~f0" 2>nul',
    ];
    fs.writeFileSync(bat, lines.join('\r\n') + '\r\n', 'utf8');
    spawn('explorer.exe', [bat], { stdio: 'ignore', windowsHide: true });
    note('full-update bat launched');
  }

  function startAuto(intervalMs = 6 * 3600 * 1000) {
    if (timer) return;
    const tick = () => {
      check({ silent: true }).catch(() => {});
    };
    timer = setInterval(tick, intervalMs);
    if (timer.unref) timer.unref();
  }

  function stopAuto() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function status() {
    return { ...state, current: version, appDir, updateDir: UPDATE_DIR, packaged: !!isPackaged };
  }

  return { check, prepare, pending, applyNow, relaunchAfterQuit, relaunchViaBat, startAuto, stopAuto, status, cmpVersion };
}

module.exports = { createUpdater, cmpVersion, friendlyError, MANIFEST_URL, ASSET_BASE, REPO };
