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
const crypto = require('crypto');
const { spawn } = require('child_process');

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
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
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

// 手动跟随 302：release 资产会跳到 release-assets.githubusercontent.com 的签名地址
function openUrl(urlStr, ua, redirects = 6) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      return reject(new Error('bad url'));
    }
    const mod = u.protocol === 'http:' ? require('http') : https;
    const req = mod.get(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + u.search,
        headers: { 'User-Agent': ua, Accept: '*/*' },
        timeout: 30000,
      },
      (res) => {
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
      }
    );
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
      if (onState) onState({ ...state });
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
      setState({ phase: PHASE.error, error: String(e.message || e) });
      note('check failed: ' + (e.message || e));
      return { ok: false, error: String(e.message || e) };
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

  // 写一个「等本进程退出 → 覆盖 → 重启」的 PowerShell 脚本，然后调用方负责退出
  function buildApplyScript(prepared) {
    const dst = prepared.mode === 'app' ? path.join(appDir, 'resources', 'app') : appDir;
    const script = path.join(UPDATE_DIR, 'apply.ps1');
    const lines = [
      'param([int]$TargetPid, [string]$Src, [string]$Dst, [string]$Exe)',
      "$ErrorActionPreference = 'SilentlyContinue'",
      'for ($i = 0; $i -lt 240; $i++) {',
      '  $p = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue',
      '  if (-not $p) { break }',
      '  Start-Sleep -Milliseconds 500',
      '}',
      'Start-Sleep -Milliseconds 600',
      'robocopy $Src $Dst /MIR /NFL /NDL /NJH /NJS /R:3 /W:1 | Out-Null',
      'if ($LASTEXITCODE -lt 8) {',
      '  Start-Process -FilePath $Exe -WorkingDirectory (Split-Path -Parent $Exe)',
      '}',
      'Start-Sleep -Seconds 2',
      'Remove-Item $Src -Recurse -Force -ErrorAction SilentlyContinue',
    ];
    // 带 BOM 写，路径里的中文才不会被 powershell 读成乱码
    fs.writeFileSync(script, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
    return { script, dst };
  }

  function launchApply(prepared) {
    const { script, dst } = buildApplyScript(prepared);
    const args = [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-File',
      script,
      '-TargetPid',
      String(process.pid),
      '-Src',
      prepared.stageRoot,
      '-Dst',
      dst,
      '-Exe',
      exePath,
    ];
    const p = spawn('powershell.exe', args, { detached: true, stdio: 'ignore', windowsHide: true });
    p.unref();
    note('apply script launched -> ' + dst);
    return true;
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

  return { check, prepare, pending, launchApply, startAuto, stopAuto, status, cmpVersion };
}

module.exports = { createUpdater, cmpVersion, MANIFEST_URL, ASSET_BASE, REPO };
