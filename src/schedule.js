'use strict';
// 作息：按小时切换状态、整点报时、久坐提醒、随机小动作。
// 只依赖注入的 sendCmd 与配置读写，不直接碰 Electron，方便单独测。

// 每个时段进入时只触发一次。from <= h < to。
const BANDS = [
  { from: 5, to: 7, expr: '呆呆眼', motion: 'aidale', text: '唔…天亮了…再躺一会儿' },
  { from: 7, to: 9, expr: '蛋包饭', motion: 'ketchup', text: '早上好，今天也要好好吃饭' },
  { from: 11, to: 13, expr: '巴菲', motion: 'open', text: '到饭点啦，先吃饭再干活' },
  { from: 13, to: 15, expr: '闭眼口水', motion: null, text: '午后好困…让我眯五分钟' },
  { from: 15, to: 17, expr: '巴菲', motion: null, text: '下午茶时间，要不要喝点什么' },
  { from: 17, to: 19, expr: '开心兴奋', motion: 'paopao', text: '快下班啦，撑住' },
  { from: 19, to: 22, expr: '星星眼', motion: null, text: '晚上好呀' },
  { from: 22, to: 24, expr: '流汗', motion: null, text: '这么晚了还不睡吗' },
  { from: 0, to: 5, expr: '晕晕', motion: null, text: '再熬下去真要变成鲸鱼干了' },
];

const HOUR_TEXT = ['零点', '一点', '两点', '三点', '四点', '五点', '六点',
  '七点', '八点', '九点', '十点', '十一点', '十二点'];

const TWITCH = ['问号', '感叹号', '调皮', '鲸鱼', '爱心眼', '星星眼', '喵喵手~喵~动画'];

const SIT_TEXT = [
  '坐太久了，起来动一动',
  '腰要断了，站起来走两步',
  '喝口水吧，我等你回来',
];

function createSchedule(ctx) {
  const { sendCmd, loadCfg, saveCfg, isBusy } = ctx;
  const TICK = 20000;

  let timer = null;
  let lastBand = null;
  let lastChimeHour = -1;
  let lastUserAt = Date.now();
  let lastSitAt = 0;
  let lastTwitchAt = Date.now();
  let twitchOff = null;
  let lastHello = Date.now();

  function cfg() {
    const c = loadCfg() || {};
    return {
      on: c.scheduleOn !== false,
      chime: c.chimeOn === true,
      sit: c.sitOn !== false,
      idle: c.idleOn !== false,
      sitEvery: Math.max(10, Number(c.sitEvery) || 45),
      idleEvery: Math.max(2, Number(c.idleEvery) || 6),
    };
  }

  function bandOf(h) {
    return BANDS.find((b) => h >= b.from && h < b.to) || null;
  }

  async function say(text, duration = 9000) {
    if (isBusy()) return;
    await sendCmd('say', { text, duration }).catch(() => {});
  }

  async function expr(name, hold = 6000) {
    if (!name) return;
    await sendCmd('expression', { names: [name], tag: 'schedule', on: true }).catch(() => {});
    setTimeout(() => {
      sendCmd('expression', { names: [name], tag: 'schedule', on: false }).catch(() => {});
    }, hold);
  }

  async function motion(name) {
    if (!name) return;
    await sendCmd('motion', { name }).catch(() => {});
  }

  async function tick() {
    const c = cfg();
    const now = new Date();
    const h = now.getHours();
    const m = now.getMinutes();

    if (!c.on) {
      lastBand = null;
      return;
    }

    // 时段切换
    const b = bandOf(h);
    const key = b ? `${b.from}` : null;
    if (key !== lastBand) {
      lastBand = key;
      if (b && !isBusy()) {
        await motion(b.motion);
        await expr(b.expr, 8000);
        await say(b.text);
        return;
      }
    }

    // 整点报时
    if (c.chime && m < 1 && lastChimeHour !== h) {
      lastChimeHour = h;
      if (!isBusy()) {
        await expr('感叹号', 4000);
        await say(`${HOUR_TEXT[h] || h + '点'}了`);
        return;
      }
    }

    // 久坐提醒
    if (c.sit) {
      const idleMin = (Date.now() - lastUserAt) / 60000;
      const sinceSit = (Date.now() - lastSitAt) / 60000;
      if (idleMin >= c.sitEvery && sinceSit >= c.sitEvery) {
        lastSitAt = Date.now();
        if (!isBusy()) {
          await expr('流汗', 6000);
          await say(SIT_TEXT[Math.floor(Math.random() * SIT_TEXT.length)]);
          return;
        }
      }
    }

    const level = ctx.level?.() || 1;
    const interval = level >= 4 ? 45 : 90;
    if (c.idle && level >= 3 && h >= 8 && h < 22 && !isBusy() &&
        Date.now() - Math.max(lastHello, lastUserAt) >= interval * 60000) {
      lastHello = Date.now();
      const lines = ['我在旁边陪着你呢。', '刚刚游了一圈，又回来啦。', '今天有没有遇到开心的事？'];
      await say(lines[Math.floor(Math.random() * lines.length)]);
      return;
    }

    // 随机小动作
    if (c.idle && (Date.now() - lastTwitchAt) / 60000 >= c.idleEvery && !isBusy()) {
      lastTwitchAt = Date.now();
      const name = TWITCH[Math.floor(Math.random() * TWITCH.length)];
      await sendCmd('expression', { names: [name], tag: 'twitch', on: true }).catch(() => {});
      clearTimeout(twitchOff);
      twitchOff = setTimeout(() => {
        sendCmd('expression', { names: [name], tag: 'twitch', on: false }).catch(() => {});
      }, 6000);
    }
  }

  function start() {
    if (timer) return;
    // 启动时先不补报当前时段，避免一开机就冒气泡
    const h = new Date().getHours();
    lastBand = bandOf(h) ? String(bandOf(h).from) : null;
    lastTwitchAt = Date.now();
    timer = setInterval(() => {
      tick().catch(() => {});
    }, TICK);
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    clearTimeout(twitchOff);
  }

  // 用户有任何主动操作时调用，用来重置久坐计时
  function touch() {
    lastUserAt = Date.now();
    lastSitAt = 0;
  }

  function status() {
    const c = cfg();
    return {
      on: c.on,
      chime: c.chime,
      sit: c.sit,
      idle: c.idle,
      sitEvery: c.sitEvery,
      idleEvery: c.idleEvery,
      band: bandOf(new Date().getHours())?.from ?? null,
    };
  }

  function apply(patch) {
    const cur = loadCfg() || {};
    const next = { ...cur };
    if (patch.on != null) next.scheduleOn = !!patch.on;
    if (patch.chime != null) next.chimeOn = !!patch.chime;
    if (patch.sit != null) next.sitOn = !!patch.sit;
    if (patch.idle != null) next.idleOn = !!patch.idle;
    saveCfg(next);
    if (patch.on === false) lastBand = null;
    else if (patch.on === true) {
      const b = bandOf(new Date().getHours());
      lastBand = b ? String(b.from) : null;
    }
    return status();
  }

  return { start, stop, touch, status, apply, tick };
}

module.exports = { createSchedule, BANDS };
