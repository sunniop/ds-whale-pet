(() => {
  const el = id => document.getElementById(id);
  let previous = '';
  async function refresh(op = 'read') {
    const r = await window.panel.bond(op, op === 'save' ? el('memoText').value : '', op === 'tips' ? el('bondTips').checked : el('memoOn').checked);
    const { a, mood, memory } = r;
    el('bondLevel').textContent = 'Lv.' + a.level + ' · ' + a.stage;
    el('bondMeter').value = a.score;
    el('bondStats').textContent = a.score + ' / 100　·　今日 +' + a.today + '/20　·　互动 ' + a.days + ' 天';
    el('bondMood').textContent = '最近表情 · ' + mood;
    if (op === 'init') el('bondTips').checked = r.tips;
    if (op === 'pat' || op === 'gift') el('bondReply').textContent = r.reply;
    if (op === 'init' || op === 'save') {
      el('memoText').value = memory.text;
      el('memoOn').checked = memory.enabled;
      el('memoState').textContent = memory.enabled ? '直连可用' : memory.text ? '仅本机' : '未设置';
    }
    if (op === 'save') el('memoHint').textContent = memory.text ? '已保存' : '已清除';
    if (previous === JSON.stringify(a.log)) return;
    previous = JSON.stringify(a.log);
    el('bondLog').textContent = a.log.map(e => new Date(e.at).toLocaleString('zh-CN') + '　' + e.reason + '　' + (e.delta > 0 ? '+' : '') + e.delta).join('\n') || '还没有记录，试试摸摸头。';
  }
  const run = op => refresh(op).catch(() => { el('bondReply').textContent = '无法更新，请重新打开面板。'; });
  el('bondGift').onclick = () => run('gift');
  el('bondTips').onchange = () => run('tips');
  el('bondPat').onclick = () => run('pat');
  el('memoSave').onclick = () => run('save');
  el('memoClear').onclick = () => {
    if (!confirm('清除这段本地记忆和直连短期对话？')) return;
    el('memoText').value = '';
    el('memoOn').checked = false;
    run('save');
  };
  run('init');
  setInterval(() => {
    if (!document.hidden && el('company').classList.contains('active')) run('read');
  }, 1500);
})();
