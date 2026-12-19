 /**
  * TimeCut 前端 SPA 引擎
  * 纯 Vanilla JS 单页应用
  */
 
 // ── API 客户端 ──
 const API = {
   async get(path) {
     const res = await fetch(path);
     if (!res.ok) throw new Error(`GET ${path} ${res.status}`);
     return res.json();
   },
   async put(path, data) {
     const res = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
     if (!res.ok) throw new Error(`PUT ${path} ${res.status}`);
     return res.json();
   },
   async post(path) {
     const res = await fetch(path, { method: 'POST' });
     if (!res.ok) throw new Error(`POST ${path} ${res.status}`);
     return res.json();
   },
   async del(path) {
     const res = await fetch(path, { method: 'DELETE' });
     if (!res.ok) throw new Error(`DELETE ${path} ${res.status}`);
     return res.json();
   }
 };
 
 // ── Toast 通知 ──
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg, type = 'info') {
   const c = document.getElementById('toast-container');
   const el = document.createElement('div');
   const colors = { info: 'bg-accent-600', success: 'bg-green-600', error: 'bg-red-600', warning: 'bg-yellow-600' };
   el.className = `${colors[type] || colors.info} text-white px-4 py-2.5 rounded-lg shadow-lg text-sm flex items-center gap-2 animate__fadeIn`;
   el.innerHTML = msg;
   c.appendChild(el);
   setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.3s'; setTimeout(() => el.remove(), 300); }, 3000);
 }
 
 // ── 自定义确认框（玻璃拟态，替代原生 confirm）──
function showConfirm({ title = '确认操作', message = '', confirmText = '确定', cancelText = '取消', danger = false } = {}) {
  return new Promise(resolve => {
    document.getElementById('confirm-modal')?.remove();
    const wrap = document.createElement('div');
    wrap.id = 'confirm-modal';
    wrap.className = 'confirm-overlay';
    wrap.innerHTML = `
      <div class="confirm-card glass" role="alertdialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="confirm-title">${escapeHtml(title)}</div>
        <div class="confirm-msg">${message}</div>
        <div class="confirm-actions">
          <button class="confirm-cancel" type="button">${escapeHtml(cancelText)}</button>
          <button class="confirm-ok ${danger ? 'confirm-danger' : 'grad-btn'}" type="button">${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('show'));
    const okBtn = wrap.querySelector('.confirm-ok');
    const cancelBtn = wrap.querySelector('.confirm-cancel');
    okBtn.focus();
    function close(result) {
      document.removeEventListener('keydown', onKey, true);
      wrap.classList.remove('show');
      setTimeout(() => wrap.remove(), 180);
      resolve(result);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(false); }
      else if (e.key === 'Enter') { e.preventDefault(); close(true); }
    }
    document.addEventListener('keydown', onKey, true);
    okBtn.addEventListener('click', () => close(true));
    cancelBtn.addEventListener('click', () => close(false));
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(false); });
  });
}

// 生成确认文案：带日期、片段数估算时长、可随时停止提示
async function confirmGenerate(date) {
  let estimate = '可能需要几分钟';
  if (date) {
    try {
      const recs = await API.get(`/api/recordings?date=${date}&page_size=1`);
      if (recs.total) estimate = `共 ${recs.total} 个录像片段，预计约 ${Math.max(1, Math.round(recs.total * 32 / 60))} 分钟`;
    } catch (e) { /* 估算失败用默认文案 */ }
  }
  const when = date ? `<b>${escapeHtml(date)}</b> 的精华视频` : '最近一天有录像的精华视频';
  return showConfirm({
    title: '生成精华视频',
    message: `生成 ${when}？<br><span class="confirm-sub">${estimate}，生成过程中可随时停止。</span>`,
    confirmText: '开始生成',
  });
}

// ── 导航 ──
 const PAGES = ['dashboard', 'live', 'recordings', 'highlights', 'settings']; // 日记默认关，导航隐藏（设置里开启后仍可通过 #diary 访问需改此处）
const PAGE_TITLES = { dashboard: '概览', live: '直播', recordings: '录像', highlights: '精华', diary: '日记', settings: '设置' };
 
 function navigate(page) {
   document.querySelectorAll('.nav-link').forEach(el => el.classList.remove('active'));
   document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
   const link = document.querySelector(`[data-page="${page}"]`);
   if (link) link.classList.add('active');
   document.getElementById('page-title').textContent = PAGE_TITLES[page] || page;
   renderPage(page);
 }
 
 window.addEventListener('hashchange', () => {
   const page = location.hash.slice(1) || 'dashboard';
   if (PAGES.includes(page)) navigate(page);
 });
 
 // ── 时钟 ──
 function updateClock() {
   document.getElementById('clock').textContent = new Date().toLocaleString('zh-CN', { hour12: false });
 }
 setInterval(updateClock, 1000);
 
 // ── 系统状态 ──
 async function updateStatus() {
   try {
     const h = await API.get('/api/health');
     const dot = document.getElementById('status-dot');
     const txt = document.getElementById('status-text');
     if (h.status === 'ok') {
       dot.className = 'w-2 h-2 rounded-full bg-green-500';
       txt.textContent = h.recording ? '录像中' : '已就绪'; if (h.version) { const v='v'+h.version; const b=document.getElementById('version-badge'); if(b)b.textContent=v; const f=document.getElementById('version-foot'); if(f)f.textContent=v; }
     } else {
       dot.className = 'w-2 h-2 rounded-full bg-yellow-500';
       txt.textContent = '异常';
     }
   } catch { document.getElementById('status-dot').className = 'w-2 h-2 rounded-full bg-red-500'; document.getElementById('status-text').textContent = '离线'; }
 }
 setInterval(updateStatus, 10000);
 
 // ── 页面渲染器 ──
 function renderPage(page) {
   const content = document.getElementById('page-content');
   const renderers = { dashboard: renderDashboard, live: renderLive, recordings: renderRecordings, highlights: renderHighlights, diary: renderDiary, settings: renderSettings };
   if (renderers[page]) renderers[page](content);
 }
 
 // ══════════ 日历控件（绿=有精华 黄=有录像未生成 灰=无录像）══════════
let calMonth = null; // 'YYYY-MM'
function calMonthStr(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }

async function renderCalendar(containerId) {
  const box = document.getElementById(containerId);
  if (!box) return;
  if (!calMonth) calMonth = calMonthStr(new Date());
  const [y, m] = calMonth.split('-').map(Number);
  let days = {};
  try { days = (await API.get(`/api/highlights/calendar?month=${calMonth}`)).days || {}; } catch (e) { /* 忽略 */ }
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // 周一为首列
  const total = new Date(y, m, 0).getDate();
  const today = fmtDate(new Date());
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<div class="cal-d dim"></div>';
  for (let d = 1; d <= total; d++) {
    const date = `${calMonth}-${String(d).padStart(2, '0')}`;
    const st = (days[date] || {}).status || 'none';
    const cls = st === 'highlight' ? 'has' : st === 'missing' ? 'miss' : '';
    const dot = st !== 'none' ? '<i></i>' : '';
    const click = st === 'highlight' ? `onclick="playHighlight(${days[date].highlight_id}, '${date}')"`
      : st === 'missing' ? `onclick="triggerHighlightDate('${date}')"` : '';
    const title = st === 'highlight' ? '有精华，点击播放' : st === 'missing' ? '有录像未生成，点击生成' : '无录像';
    cells += `<div class="cal-d ${cls}${date === today ? ' today' : ''}" ${click} title="${date} ${title}">${d}${dot}</div>`;
  }
  box.innerHTML = `
    <div class="cal-head"><button class="cal-nav" onclick="calShift(-1,'${containerId}')" title="上个月">‹</button>
    <span>${y} 年 ${m} 月</span>
    <button class="cal-nav" onclick="calShift(1,'${containerId}')" title="下个月">›</button></div>
    <div class="cal-week"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
    <div class="cal-days">${cells}</div>
    <div class="cal-legend"><span><b style="background:#3ddc97"></b>有精华</span><span><b style="background:#ffd166"></b>有录像未生成</span><span><b style="background:#555"></b>无录像</span></div>`;
}

window.calShift = function(delta, containerId) {
  const [y, m] = calMonth.split('-').map(Number);
  calMonth = calMonthStr(new Date(y, m - 1 + delta, 1));
  renderCalendar(containerId);
};

window.triggerHighlightDate = async function(date) {
  if (!await confirmGenerate(date)) return;
  try {
    const res = await fetch(`/api/highlights/trigger?date=${date}`, { method: 'POST' });
    const data = await res.json();
    if (data.status === 'ok') { toast(data.message || '已开始生成', 'success'); openJobPanel('highlight'); ensureJobPolling(); }
    else toast(data.message || '触发失败', 'error');
  } catch (e) { toast(`触发失败: ${e.message}`, 'error'); }
};

function hlItemHtml(h) {
  const d = new Date(h.date + 'T00:00:00');
  const label = `${d.getMonth() + 1}月${d.getDate()}日 ${'周' + '日一二三四五六'[d.getDay()]}`;
  return `<div class="hl-item">
    <img class="hl-thumb" src="/api/highlights/${h.id}/thumbnail" loading="lazy" onclick="playHighlight(${h.id}, '${h.date}')" onerror="this.removeAttribute('src')" alt="">
    <div class="hl-meta"><b>${label}</b><small>${h.duration_min} 分钟 · ${h.clip_count} 个片段 · ${h.file_size_mb} MB · ${strategyLabel(h.strategy)}</small></div>
    <span class="pill p-ok">已生成</span>
    ${h.recordings_count ? `<button onclick="cleanupRecordings('${h.date}', ${h.recordings_count}, ${h.recordings_size_mb})" class="btn text-xs px-2.5 py-1.5 rounded-full bg-amber-500/15 hover:bg-amber-500/30 text-amber-300" title="删除该日原始录像，保留精华视频">清理原录像</button>` : ''}
    <button onclick="playHighlight(${h.id}, '${h.date}')" class="btn text-xs px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white">播放</button>
    <button onclick="deleteHighlight(${h.id})" class="btn text-xs px-2.5 py-1.5 rounded-full bg-red-500/15 hover:bg-red-500/30 text-red-300">删除</button>
  </div>`;
}

function missingItemHtml(date) {
  const d = new Date(date + 'T00:00:00');
  const label = `${d.getMonth() + 1}月${d.getDate()}日 ${'周' + '日一二三四五六'[d.getDay()]}`;
  return `<div class="hl-item">
    <div class="hl-thumb-missing" title="未生成"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></div>
    <div class="hl-meta"><b>${label}</b><small>有录像 · 未生成精华</small></div>
    <span class="pill p-warn">未生成</span>
    <button onclick="triggerHighlightDate('${date}')" class="btn grad-btn text-xs px-3 py-1.5">生成</button>
  </div>`;
}

// ══════════ 概览 ══════════
async function renderDashboard(el) {
  el.innerHTML = '<div class="text-center py-20 text-[#c3c6ea]"><div class="animate-spin w-8 h-8 border-2 border-[#7c6cff] border-t-transparent rounded-full mx-auto mb-3"></div>加载中...</div>';
  try {
    const [health, stats, highlights, settings, missing, job] = await Promise.all([
      API.get('/api/health'), API.get('/api/recordings/stats'),
      API.get('/api/highlights?page_size=8&sort=desc'), API.get('/api/settings'),
      API.get('/api/highlights/missing').catch(() => ({ missing: [], count: 0 })),
      API.get('/api/highlights/job').catch(() => ({ running: false })),
    ]);
    const today = fmtDate(new Date());
    const todayHl = (highlights.items || []).find(h => h.date === today);
    const todayState = job.running
      ? `<span class="run">生成中 ${job.percent || 0}%</span>`
      : todayHl ? '<span class="ok">已生成</span>' : '<span class="warn">未生成</span>';
    const diskPct = stats.disk_percent;
    el.innerHTML = `
    <div class="stats-grid">
      <div class="glass p-4"><div class="stat-label">今日精华</div>
        <div class="stat-num" id="dash-today-state">${todayState}</div>
        <div class="stat-sub" id="dash-today-sub">${job.running ? `${escapeHtml(job.stage || '')} ${job.done || 0}/${job.total || 0}` : `每天 ${settings.highlight_schedule_time} 自动生成`}</div>
        <div class="bar mt-2" id="dash-today-bar" style="${job.running ? '' : 'display:none'}"><i style="width:${job.percent || 0}%"></i></div>
        <span id="dash-stop-slot">${job.running ? stopBtnHtml() : ''}</span></div>
      <div class="glass p-4"><div class="stat-label">缺失天数</div>
        <div class="stat-num ${missing.count ? 'warn' : 'ok'}">${missing.count} <small>天</small></div>
        <div class="stat-sub">${missing.count ? `${missing.missing[0]} 至 ${missing.missing[missing.missing.length - 1]}` : '全部日期已生成'}</div></div>
      <div class="glass p-4 cursor-pointer" onclick="navigate('recordings')"><div class="stat-label">录像总量</div>
        <div class="stat-num">${stats.total_size_gb} <small>GB</small></div>
        <div class="stat-sub">保留 ${stats.retention_days} 天 · ${stats.total_recordings} 个片段</div></div>
      <div class="glass p-4"><div class="stat-label">存储空间</div>
        <div class="stat-num">${diskPct != null ? diskPct + '<small>%</small>' : '—'}</div>
        <div class="stat-sub">${stats.disk_free_gb != null ? `可用 ${stats.disk_free_gb} GB / 共 ${stats.disk_total_gb} GB` : '无法读取'}</div></div>
      <div class="glass p-4"><div class="stat-label">下次自动生成</div>
        <div class="stat-num">${settings.highlight_enabled ? settings.highlight_schedule_time : '已关闭'}</div>
        <div class="stat-sub">${(highlights.items || [])[0] ? `最近精华 ${(highlights.items)[0].date}` : '暂无精华'} · ${escapeHtml(settings.camera_name || '')}</div>
        <div class="stat-sub">${health.recording ? 'RTSP 录制中' : '瘦身模式 · 外部录像'}</div></div>
    </div>
    <div class="dash-grid">
      <div class="glass p-4">
        <div id="dash-calendar"></div>
        ${missing.count ? `<button onclick="backfillMissing(${JSON.stringify(missing.missing).replace(/"/g, '&quot;')})" class="btn grad-btn text-xs px-4 py-2 mt-3">一键补生成 ${missing.count} 天</button>` : ''}
      </div>
      <div class="glass p-4">
        <div class="card-title">精华视频 · 最近</div>
        <div class="hl-list">
          ${(missing.missing || []).slice(-3).reverse().map(missingItemHtml).join('')}
          ${(highlights.items || []).map(hlItemHtml).join('') || '<div class="text-sm text-[#c3c6ea] py-8 text-center">暂无精华视频</div>'}
        </div>
        <button onclick="navigate('highlights')" class="btn text-xs text-[#b3a8ff] mt-3 hover:text-white">查看全部精华 →</button>
      </div>
      <div class="glass p-4 dash-side">
        <div class="card-title">任务与状态</div>
        <div class="kv-row"><span>精华生成</span><span id="dash-task-pill">${job.running ? `<span class="pill p-run">${job.percent || 0}%</span>` : '<span class="pill p-ok">空闲</span>'}</span></div>
        <div class="bar my-2" id="dash-task-bar" style="${job.running ? '' : 'display:none'}"><i style="width:${job.percent || 0}%"></i></div>
        <div class="stat-sub" id="dash-task-sub">${job.running ? `${escapeHtml(job.stage || '')} ${escapeHtml(job.current || '')}` : ''}</div>
        <div class="kv-row"><span>补生成队列</span><span>${missing.count} 天待处理</span></div>
        <div class="kv-row"><span>每日生成</span><span>${settings.highlight_enabled ? settings.highlight_schedule_time : '已关闭'}</span></div>
        <div class="kv-row"><span>精华总数</span><span>${highlights.total} 个</span></div>
        <div class="kv-row"><span>摄像头</span><span class="truncate max-w-[150px]" title="${escapeHtml(settings.camera_name || '')}">${escapeHtml(settings.camera_name || '未设置')}</span></div>
        <div class="kv-row"><span>版本</span><span>v${health.version || '1.0.0'}</span></div>
      </div>
    </div>`;
    renderCalendar('dash-calendar');
    ensureJobPolling();
    if (job.running && !document.getElementById('job-panel')) openJobPanel('highlight');
  } catch (e) { el.innerHTML = `<div class="text-red-300 text-center py-20">加载失败: ${e.message}</div>`; }
}

// ══════════ 录制控制 ══════════
window.toggleRecording = async function() {
  try {
    const h = await API.get('/api/health');
    const action = h.recording ? 'stop' : 'start';
    await API.post(`/api/recordings/control/${action}`);
    toast(action === 'start' ? '已开始录制' : '已停止录制', 'success');
    updateStatus();
    renderDashboard(document.getElementById('page-content'));
  } catch (e) { toast(`操作失败: ${e.message}`, 'error'); }
};

// ══════════ 实时画面 ══════════
async function loadGo2RtcPlayer() {
  const player = document.getElementById('live-player');
  if (!player) return;

  try {
    // 动态获取 go2rtc 流名（从摄像头 RTSP 地址解析，避免硬编码导致 notfound）
    let streamName = 'cam';
    try {
      const s = await API.get('/api/settings');
      if (s.camera_rtsp_url) {
        const path = s.camera_rtsp_url.split('/').pop();
        if (path) streamName = decodeURIComponent(path);
      }
    } catch (e) {
      // 设置接口失败时回退到默认流名 cam
    }
    // 动态加载本地 video-stream 组件（同源加载，避免跨域限制）
    if (!window.customElements.get('video-stream')) {
      await import('/js/video-stream.js');
    }
    // 组件就绪后再动态创建元素(必须用 JS 赋值 src,触发组件连接逻辑)
    const host = window.location.hostname || 'localhost';
    const vs = document.createElement('video-stream');
    vs.style.display = 'block';
    vs.style.width = '100%';
    vs.style.height = '100%';
    vs.mode = 'mse';
    vs.background = false;
    vs.src = `ws://${host}:1984/api/ws?src=${encodeURIComponent(streamName)}`;
    player.innerHTML = '';
    player.appendChild(vs);
  } catch (e) {
    player.innerHTML = `<div class="w-full h-full flex items-center justify-center text-red-400 text-sm">加载失败: ${e.message}</div>`;
  }
}

function renderLive(el) {
  el.innerHTML = `
    <div class="max-w-4xl mx-auto">
      <div class="bg-timecut-800 rounded-xl border border-timecut-700 overflow-hidden">
        <div class="aspect-video bg-timecut-900 relative" id="live-player">
          <div class="absolute inset-0 w-full h-full flex items-center justify-center text-timecut-500 text-sm">正在加载实时画面...</div>
        </div>
        <div class="p-3 border-t border-timecut-700 flex justify-between items-center">
          <span class="text-xs text-timecut-500">go2rtc 实时流</span>
          <button onclick="refreshLive()" class="btn text-xs bg-timecut-700 hover:bg-timecut-600 text-timecut-300 px-3 py-1.5 rounded-lg">刷新</button>
        </div>
      </div>
    </div>
  `;
  loadGo2RtcPlayer();
}

function refreshLive() {
  toast('画面刷新中...', 'info');
  renderLive(document.getElementById('page-content'));
}
 
 // ══════════ 录像回看 ══════════
 async function renderRecordings(el) {
   el.innerHTML = '<div class="text-timecut-400 text-center py-20"><div class="animate-spin w-8 h-8 border-2 border-accent-500 border-t-transparent rounded-full mx-auto mb-3"></div>加载中...</div>';
   try {
     const dates = ((await API.get('/api/recordings/dates')).dates || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
     if (!dates.length) {
       el.innerHTML = '<div class="text-timecut-500 text-center py-16 bg-timecut-800 rounded-xl border border-timecut-700">暂无录像文件</div>';
       return;
     }
     const today = fmtDate(new Date());
     // 默认当天；当天无录像时取最近一天
     const active = dates.includes(today) ? today : dates[0];
     renderRecPicker(el, dates, active);
     await renderRecList(active);
   } catch (e) { el.innerHTML = `<div class="text-red-400 text-center py-20">加载失败: ${e.message}</div>`; }
 }

 function fmtDate(d) {
   const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
   return `${y}-${m}-${day}`;
 }

 function renderRecPicker(el, dates, active) {
   const years = [...new Set(dates.map(d => d.slice(0, 4)))].sort().reverse();
   const [y, m] = active.split('-');
   const months = [...new Set(dates.filter(d => d.startsWith(y + '-')).map(d => d.slice(5, 7)))].sort();
   const days = dates.filter(d => d.startsWith(`${y}-${m}-`)).map(d => d.slice(8)).sort().reverse();
   el.innerHTML = `
     <div class="mb-4 flex items-center gap-2 flex-wrap">
       <h3 class="text-sm font-semibold text-timecut-300">录像文件</h3>
       <select id="rec-y" onchange="recReload()" class="bg-timecut-800 border border-timecut-700 rounded-lg px-2 py-1.5 text-xs text-timecut-200 focus:outline-none focus:border-accent-500">
         ${years.map(v => `<option value="${v}"${v === y ? ' selected' : ''}>${v}年</option>`).join('')}
       </select>
       <select id="rec-m" onchange="recReload()" class="bg-timecut-800 border border-timecut-700 rounded-lg px-2 py-1.5 text-xs text-timecut-200 focus:outline-none focus:border-accent-500">
         ${months.map(v => `<option value="${v}"${v === m ? ' selected' : ''}>${Number(v)}月</option>`).join('')}
       </select>
       <select id="rec-d" onchange="recReload()" class="bg-timecut-800 border border-timecut-700 rounded-lg px-2 py-1.5 text-xs text-timecut-200 focus:outline-none focus:border-accent-500">
         ${days.map(v => `<option value="${v}"${v === active.slice(8) ? ' selected' : ''}>${Number(v)}日</option>`).join('')}
       </select>
       <span id="rec-count" class="text-xs text-timecut-500"></span>
     </div>
     <div id="rec-list"><div class="text-timecut-400 text-center py-20"><div class="animate-spin w-8 h-8 border-2 border-accent-500 border-t-transparent rounded-full mx-auto mb-3"></div>加载中...</div></div>`;
 }

 function fmtDuration(sec) {
   // 秒数格式化为 时:分:秒（不足 1 小时省略小时），如 7200 -> 2:00:00，75 -> 01:15
   sec = Math.round(sec);
   const h = Math.floor(sec / 3600);
   const m = Math.floor((sec % 3600) / 60);
   const s = sec % 60;
   const mm = String(m).padStart(2, '0');
   const ss = String(s).padStart(2, '0');
   return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
 }

 function recTable(items) {
   return `
     <div class="bg-timecut-800 rounded-xl border border-timecut-700 overflow-hidden">
       <table class="w-full text-sm">
         <thead><tr class="border-b border-timecut-700 text-timecut-500 text-xs">
           <th class="text-left py-3 px-4">画面</th>
           <th class="text-left py-3 px-4">时间</th>
           <th class="text-right py-3 px-4">时长</th>
           <th class="text-right py-3 px-4">大小</th>
           <th class="text-right py-3 px-4">运动</th>
         </tr></thead>
         <tbody>${items.map(r => `
           <tr class="border-b border-timecut-700/50 hover:bg-timecut-700/30 cursor-pointer" onclick="playRecording(${r.id}, '${r.start_time ? new Date(r.start_time).toLocaleString('zh-CN', { hour12: false }) : ''}')">
             <td class="py-2 px-4"><img src="/api/recordings/${r.id}/thumbnail" class="w-24 h-14 object-cover rounded border border-timecut-700" loading="lazy" onerror="this.style.display='none'"></td>
             <td class="py-2.5 px-4 text-timecut-200">${r.start_time ? new Date(r.start_time).toLocaleString('zh-CN', { hour12: false }) : '-'}</td>
             <td class="py-2.5 px-4 text-right text-timecut-400">${r.duration ? fmtDuration(r.duration) : '-'}</td>
             <td class="py-2.5 px-4 text-right text-timecut-400">${r.file_size_mb} MB</td>
             <td class="py-2.5 px-4 text-right">${r.has_motion ? '<span class="text-green-400">●</span>' : '<span class="text-timecut-600">○</span>'}</td>
           </tr>
         `).join('')}</tbody>
       </table>
     </div>`;
 }

 async function renderRecList(date) {
   const list = document.getElementById('rec-list');
   const countEl = document.getElementById('rec-count');
   if (!list) return;
   list.innerHTML = '<div class="text-timecut-400 text-center py-20"><div class="animate-spin w-8 h-8 border-2 border-accent-500 border-t-transparent rounded-full mx-auto mb-3"></div>加载中...</div>';
   try {
     const recs = await API.get(`/api/recordings?date=${date}&page_size=100`);
     if (countEl) countEl.textContent = `${date} · ${recs.total} 个文件`;
     list.innerHTML = recs.items?.length
       ? recTable(recs.items)
       : '<div class="text-timecut-500 text-center py-16 bg-timecut-800 rounded-xl border border-timecut-700">该日期无录像</div>';
   } catch (e) { list.innerHTML = `<div class="text-red-400 text-center py-20">加载失败: ${e.message}</div>`; }
 }

 window.recReload = async function() {
   const el = document.getElementById('page-content');
   const y = document.getElementById('rec-y').value;
   const m = document.getElementById('rec-m').value;
   const d = document.getElementById('rec-d').value;
   try {
     const dates = ((await API.get('/api/recordings/dates')).dates || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
     // 年份变化后月份可能不可用，月份变化后日期可能不可用，自动回退到第一个可用项
     const months = [...new Set(dates.filter(x => x.startsWith(y + '-')).map(x => x.slice(5, 7)))].sort();
     const nm = months.includes(m) ? m : (months[0] || '');
     const days = dates.filter(x => x.startsWith(`${y}-${nm}-`)).map(x => x.slice(8)).sort().reverse();
     const nd = days.includes(d) ? d : (days[0] || '');
     if (!nm || !nd) return;
     renderRecPicker(el, dates, `${y}-${nm}-${nd}`);
     await renderRecList(`${y}-${nm}-${nd}`);
   } catch (e) { toast(`加载失败: ${e.message}`, 'error'); }
 };
 
 // ══════════ 精华视频 ══════════
function strategyLabel(s) {
  return { ai: '大模型筛选', motion: '运动检测' }[s] || (s + ' 策略');
}

const HL_PAGE = 14;
let hlShowCount = HL_PAGE;      // 已生成默认只渲染最近 14 条
let hlMissingOpen = false;      // 未生成默认折叠成汇总条
let hlCache = null;             // {items, total, missing} 供展开/加载更多时局部重渲染

function hlListHtml() {
  const { items, total, missing } = hlCache;
  const missDates = (missing.missing || []).slice().reverse();
  const shown = items.slice(0, hlShowCount);
  const remain = total - shown.length;
  return `
    ${missDates.length ? `
    <div class="hl-missing-summary" onclick="toggleMissingList()">
      <div class="hl-thumb-missing"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></div>
      <div class="hl-meta"><b>${missDates.length} 天未生成</b><small>${missDates[missDates.length - 1]} 至 ${missDates[0]} · 点击${hlMissingOpen ? '收起' : '展开逐日生成'}</small></div>
      <span class="text-[#ffd166] text-sm font-bold">${hlMissingOpen ? '▾' : '▸'}</span>
    </div>
    ${hlMissingOpen ? missDates.map(missingItemHtml).join('') : ''}` : ''}
    ${shown.length ? shown.map(hlItemHtml).join('')
      : (missDates.length ? '' : '<div class="text-sm text-[#c3c6ea] py-12 text-center">暂无精华视频</div>')}
    ${remain > 0 ? `<button class="hl-load-more" onclick="loadMoreHighlights()">加载更多（还剩 ${remain} 个）</button>` : ''}`;
}

window.toggleMissingList = function() {
  hlMissingOpen = !hlMissingOpen;
  const box = document.getElementById('hl-list');
  if (box && hlCache) box.innerHTML = hlListHtml();
};

window.loadMoreHighlights = async function() {
  if (!hlCache) return;
  hlShowCount += HL_PAGE;
  if (hlShowCount > hlCache.items.length && hlCache.items.length < hlCache.total) {
    try {
      const page = Math.floor(hlCache.items.length / 100) + 1;
      const more = await API.get(`/api/highlights?page=${page + 1}&page_size=100&sort=desc`);
      hlCache.items = hlCache.items.concat(more.items || []);
    } catch (e) { /* 拉取失败就只显示已有 */ }
  }
  const box = document.getElementById('hl-list');
  if (box) box.innerHTML = hlListHtml();
};

async function renderHighlights(el) {
  el.innerHTML = '<div class="text-center py-20 text-[#c3c6ea]"><div class="animate-spin w-8 h-8 border-2 border-[#7c6cff] border-t-transparent rounded-full mx-auto mb-3"></div>加载中...</div>';
  try {
    const [data, missing] = await Promise.all([
      API.get('/api/highlights?page_size=100&sort=desc'),
      API.get('/api/highlights/missing').catch(() => ({ missing: [], count: 0 })),
    ]);
    hlCache = { items: data.items || [], total: data.total || 0, missing };
    hlShowCount = HL_PAGE;
    el.innerHTML = `
    <div class="hl-grid">
      <div class="glass p-4">
        <div id="hl-calendar"></div>
        <div class="flex gap-2 mt-3 flex-wrap">
          ${missing.count ? `<button onclick="backfillMissing(${JSON.stringify(missing.missing).replace(/"/g, '&quot;')})" class="btn grad-btn text-xs px-4 py-2">一键补生成 ${missing.count} 天</button>` : ''}
          <button onclick="triggerHighlight()" class="btn text-xs px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white">生成最近一天</button>
          <span id="hl-stop-slot"></span>
          <span id="hl-job-progress" class="text-xs run"></span>
        </div>
        <div class="stat-sub mt-3">点日历上的黄色日期生成该日精华，绿色日期直接播放。</div>
      </div>
      <div class="glass p-4">
        <div class="flex items-center gap-3 mb-3">
          <span class="card-title" style="margin:0">精华视频</span>
          <span class="text-xs text-[#c3c6ea]">已生成 ${data.total} 个${missing.count ? ` · <span class="warn">${missing.count} 天未生成</span>` : ''}</span>
        </div>
        <div class="hl-list" id="hl-list">
          ${hlListHtml()}
        </div>
      </div>
    </div>`;
    renderCalendar('hl-calendar');
    ensureJobPolling();
    try {
      const [j, d] = await Promise.all([
        API.get('/api/highlights/job'),
        API.get('/api/diary/job').catch(() => ({ running: false })),
      ]);
      if (!document.getElementById('job-panel')) {
        if (j.running) openJobPanel('highlight');
        else if (d.running) openJobPanel('diary');
      }
    } catch (e) { /* 忽略 */ }
  } catch (e) { el.innerHTML = `<div class="text-red-300 text-center py-20">加载失败: ${e.message}</div>`; }
}

window.playHighlight = function(id, dateStr) {
  const modal = document.getElementById('player-modal');
  const video = document.getElementById('player-video');
  const title = document.getElementById('player-title');
  title.textContent = `精华视频 - ${dateStr || ''}`;
  video.src = `/api/highlights/play/${id}`;
  video.load();
  modal.classList.remove('hidden');
};
 
 window.triggerHighlight = async function() {
  const d = null;
  if (!await confirmGenerate(d)) return;
  try {
    const res = await fetch('/api/highlights/trigger' + (d ? `?date=${d}` : ''), { method: 'POST' });
    const data = await res.json();
    if (data.status === 'ok') {
      toast(data.message || '已开始生成精华视频', 'success');
      openJobPanel('highlight');
    } else {
      toast(data.message || '触发失败', 'error');
    }
  } catch (e) {
    toast(`触发失败: ${e.message}`, 'error');
  }
};

window.backfillMissing = async function(dates) {
  if (!await showConfirm({ title: '补生成精华视频', message: `将按顺序补生成 <b>${dates.length} 天</b>的精华视频（${escapeHtml(dates[0])} 至 ${escapeHtml(dates[dates.length - 1])}）。<br><span class="confirm-sub">每天约 1 小时，总计约 ${dates.length} 小时，生成过程中可随时停止。</span>`, confirmText: '开始补生成' })) return;
  try {
    const res = await fetch('/api/highlights/backfill', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({dates}) });
    const data = await res.json();
    if (data.status === 'ok') { toast(data.message, 'success'); openJobPanel('highlight'); ensureJobPolling(); }
    else toast(data.message || '触发失败', 'error');
  } catch (e) { toast(`触发失败: ${e.message}`, 'error'); }
};

// ══════════ 生成任务进度面板（多 tab：精华视频 / 日记，进度条 + 滚动日志）══════════
const JOB_TABS = { highlight: '精华视频' }; // 瘦身版只显示精华任务
let jobTimer = null;
let jobLogCounts = { highlight: 0, diary: 0 };
let jobActiveTab = null;

function openJobPanel(kind) {
  if (!JOB_TABS[kind]) return;
  let panel = document.getElementById('job-panel');
  if (!panel) {
    document.body.insertAdjacentHTML('beforeend', `
      <div id="job-panel" class="fixed bottom-4 right-4 z-40 w-[400px] max-w-[92vw] glass shadow-2xl overflow-hidden">
        <div class="flex items-center justify-between px-3 py-2 border-b border-timecut-700">
          <span class="text-xs font-medium text-timecut-200">生成任务</span>
          <span id="job-panel-stop" class="ml-auto mr-2"></span>
          <button onclick="closeJobPanel()" class="text-timecut-500 hover:text-timecut-300 text-lg leading-none px-1">✕</button>
        </div>
        <div class="flex" id="job-tabs"></div>
        ${Object.keys(JOB_TABS).map(k => `
        <div class="p-3 hidden" id="job-tab-${k}">
          <div class="flex items-center justify-between mb-1.5">
            <span id="job-${k}-stage" class="text-xs text-timecut-300">准备中...</span>
            <span id="job-${k}-pct-text" class="text-xs text-timecut-500">0%</span>
          </div>
          <div class="w-full h-2 bg-timecut-700 rounded-full overflow-hidden">
            <div id="job-${k}-pct" class="h-full bg-accent-500 transition-all duration-500" style="width:0%"></div>
          </div>
          <div id="job-${k}-current" class="text-[11px] text-timecut-500 mt-1.5 truncate"></div>
          <div id="job-${k}-log" class="mt-2 h-44 overflow-y-auto bg-black/40 rounded-lg p-2 font-mono text-[11px] leading-relaxed text-timecut-400"></div>
        </div>`).join('')}
      </div>`);
  }
  jobLogCounts[kind] = 0;
  jobActiveTab = kind;
  renderJobTabs();
  switchJobTab(kind);
  pollJobs();
  if (jobTimer) clearInterval(jobTimer);
  jobTimer = setInterval(pollJobs, 1500);
}

function renderJobTabs() {
  const tabs = document.getElementById('job-tabs');
  if (!tabs) return;
  tabs.innerHTML = Object.entries(JOB_TABS).map(([k, label]) => `
    <button onclick="switchJobTab('${k}')" class="flex-1 px-3 py-2 text-xs transition-colors ${jobActiveTab === k ? 'text-accent-400 border-b-2 border-accent-500' : 'text-timecut-500 hover:text-timecut-300 border-b-2 border-transparent'}">${label}</button>`).join('');
}

window.switchJobTab = function(kind) {
  if (!JOB_TABS[kind]) return;
  jobActiveTab = kind;
  Object.keys(JOB_TABS).forEach(k => {
    const tab = document.getElementById('job-tab-' + k);
    if (tab) tab.classList.toggle('hidden', k !== kind);
  });
  renderJobTabs();
  pollJobOne(kind);
};

window.closeJobPanel = function() {
  if (jobTimer) { clearInterval(jobTimer); jobTimer = null; }
  const p = document.getElementById('job-panel');
  if (p) p.remove();
};

async function pollJobs() {
  const jobs = await Promise.all([
    API.get('/api/highlights/job').catch(() => null),
    API.get('/api/diary/job').catch(() => null),
  ]);
  if (jobs[0]) renderJobContent('highlight', jobs[0]);
  if (jobs[1]) renderJobContent('diary', jobs[1]);
  // 两个任务都结束（或都为空）后停止轮询
  if (jobs.every(j => !j || !j.running)) {
    if (jobTimer) { clearInterval(jobTimer); jobTimer = null; }
  }
}

async function pollJobOne(kind) {
  try {
    const url = kind === 'highlight' ? '/api/highlights/job' : '/api/diary/job';
    const j = await API.get(url);
    renderJobContent(kind, j);
  } catch (e) { /* 忽略 */ }
}

function renderJobContent(kind, j) {
  const pct = document.getElementById('job-' + kind + '-pct');
  const pctText = document.getElementById('job-' + kind + '-pct-text');
  const stageEl = document.getElementById('job-' + kind + '-stage');
  const curEl = document.getElementById('job-' + kind + '-current');
  if (pct) pct.style.width = (j.percent || 0) + '%';
  if (pctText) pctText.textContent = j.running ? (j.percent || 0) + '%' : (j.error ? '失败' : '完成');
  if (stageEl) stageEl.textContent = (j.stage || '') + (j.running && j.total ? ` ${j.done}/${j.total}` : '');
  if (curEl) curEl.textContent = j.current || '';
  const logBox = document.getElementById('job-' + kind + '-log');
  if (logBox && Array.isArray(j.log) && j.log.length > (jobLogCounts[kind] || 0)) {
    const frag = document.createDocumentFragment();
    for (let i = jobLogCounts[kind] || 0; i < j.log.length; i++) {
      const d = document.createElement('div');
      d.textContent = `${j.log[i].t}  ${j.log[i].text}`;
      frag.appendChild(d);
    }
    logBox.appendChild(frag);
    logBox.scrollTop = logBox.scrollHeight;
    jobLogCounts[kind] = j.log.length;
  }
  // 结束条件：任务停止且有终态信息
  const finished = !j.running && (j.message || j.error || j.percent === 100);
  if (finished && pct) {
    pct.className = 'h-full ' + (j.error ? 'bg-red-500' : 'bg-green-500');
    pct.style.width = '100%';
    const page = location.hash.slice(1) || 'dashboard';
    // 仅当停留在对应页面时刷新列表，避免覆盖其他页面内容
    if (kind === 'highlight' && page === 'highlights') renderHighlights(document.getElementById('page-content'));
    if (kind === 'diary' && page === 'diary') renderDiary(document.getElementById('page-content'));
  }
}


// ══════════ 生成进度实时轮询（概览/精华页数字自动更新）+ 停止按钮 ══════════
function stopBtnHtml() {
  return `<button onclick="cancelHighlight()" class="btn mt-2 text-xs px-3 py-1.5 rounded-full bg-red-500/20 text-red-300 hover:bg-red-500/30">■ 停止生成</button>`;
}

window.cancelHighlight = async function() {
  if (!await showConfirm({ title: '停止生成', message: '确定停止当前精华生成？<br><span class="confirm-sub">补生成队列也会一并清空，已生成的精华不受影响。</span>', confirmText: '停止生成', danger: true })) return;
  try {
    const res = await fetch('/api/highlights/cancel', { method: 'POST' });
    const data = await res.json();
    toast(data.message || '已请求停止', 'warning');
    ensureJobPolling();
  } catch (e) { toast(`停止失败: ${e.message}`, 'error'); }
};

let jobPollTimer = null;
let jobWasRunning = false;

function ensureJobPolling() {
  pollJobProgress();
  if (!jobPollTimer) jobPollTimer = setInterval(pollJobProgress, 2500);
}

async function pollJobProgress() {
  let j;
  try { j = await API.get('/api/highlights/job'); } catch (e) { return; }
  const pct = j.percent || 0;
  // 概览指标卡
  const state = document.getElementById('dash-today-state');
  if (state && j.running) state.innerHTML = `<span class="run">生成中 ${pct}%</span>`;
  const sub = document.getElementById('dash-today-sub');
  if (sub && j.running) sub.textContent = `${j.stage || ''} ${j.done || 0}/${j.total || 0}${j.date ? ' · ' + j.date : ''}`;
  const bar = document.getElementById('dash-today-bar');
  if (bar) { bar.style.display = j.running ? '' : 'none'; const i = bar.querySelector('i'); if (i) i.style.width = pct + '%'; }
  const pill = document.getElementById('dash-task-pill');
  if (pill) pill.innerHTML = j.running ? `<span class="pill p-run">${pct}%</span>` : '<span class="pill p-ok">空闲</span>';
  const tbar = document.getElementById('dash-task-bar');
  if (tbar) { tbar.style.display = j.running ? '' : 'none'; const i = tbar.querySelector('i'); if (i) i.style.width = pct + '%'; }
  const tsub = document.getElementById('dash-task-sub');
  if (tsub) tsub.textContent = j.running ? `${j.stage || ''} ${j.current || ''}` : '';
  // 停止按钮（概览 / 精华页 / 任务面板）
  const btn = j.running ? stopBtnHtml() : '';
  ['dash-stop-slot', 'hl-stop-slot', 'job-panel-stop'].forEach(id => {
    const el = document.getElementById(id);
    if (el && el.innerHTML !== btn) el.innerHTML = btn;
  });
  const prog = document.getElementById('hl-job-progress');
  if (prog) prog.textContent = j.running ? `生成中 ${j.date || ''} ${j.done || 0}/${j.total || 0} · ${pct}%` : '';
  if (j.running) { jobWasRunning = true; return; }
  // 任务刚结束：刷新当前页列表/日历，然后停轮询
  if (jobWasRunning) {
    jobWasRunning = false;
    const page = location.hash.slice(1) || 'dashboard';
    if (page === 'dashboard') renderDashboard(document.getElementById('page-content'));
    else if (page === 'highlights') renderHighlights(document.getElementById('page-content'));
  }
  if (jobPollTimer) { clearInterval(jobPollTimer); jobPollTimer = null; }
}

window.cleanupRecordings = async function(date, count, sizeMb) {
  const sizeText = sizeMb >= 1024 ? `${(sizeMb / 1024).toFixed(2)} GB` : `${sizeMb} MB`;
  if (!await showConfirm({
    title: '清理原录像',
    message: `确定删除 <b>${escapeHtml(date)}</b> 的原始录像？<br>共 <b>${count} 个文件 · ${sizeText}</b>，精华视频会保留。<br><span class="confirm-sub">⚠ 删除后不可恢复，且无法重新生成该日精华。</span>`,
    confirmText: '清理原录像', danger: true,
  })) return;
  try {
    const res = await fetch(`/api/recordings/by-date/${date}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    const freed = data.freed_gb >= 1 ? `${data.freed_gb} GB` : `${data.freed_mb} MB`;
    toast(`已清理 ${date} 原录像，释放 ${freed}`, 'success');
    const page = location.hash.slice(1) || 'dashboard';
    if (page === 'dashboard') renderDashboard(document.getElementById('page-content'));
    else renderHighlights(document.getElementById('page-content'));
  } catch (e) { toast(`清理失败: ${e.message}`, 'error'); }
};

window.deleteHighlight = async function(id) {
   if (!await showConfirm({ title: '删除精华视频', message: '确定删除这个精华视频？<br><span class="confirm-sub">删除后无法恢复，原始录像不受影响。</span>', confirmText: '删除', danger: true })) return;
   try {
     await API.del(`/api/highlights/${id}`);
     toast('已删除', 'success');
     renderHighlights(document.getElementById('page-content'));
   } catch (e) { toast(`删除失败: ${e.message}`, 'error'); }
 };
 
 // ══════════ 日记 ══════════
 async function renderDiary(el) {
   el.innerHTML = '<div class="text-timecut-400 text-center py-20"><div class="animate-spin w-8 h-8 border-2 border-accent-500 border-t-transparent rounded-full mx-auto mb-3"></div>加载中...</div>';
   try {
     const [data, status, settings] = await Promise.all([
       API.get('/api/diary'), API.get('/api/diary/status'), API.get('/api/settings'),
     ]);
     const items = data.items || [];
     el.innerHTML = `
       <div class="mb-4 flex items-center gap-3">
         <h3 class="text-sm font-semibold text-timecut-300">日记</h3>
         <span class="text-xs text-timecut-500">共 ${items.length} 篇</span>
         <button onclick="triggerDiary()" class="btn ml-auto text-xs bg-accent-600 hover:bg-accent-500 text-white px-4 py-2 rounded-lg">生成日记</button>
       </div>
       ${settings.diary_enabled ? '' : '<div class="mb-4 text-xs text-timecut-500 bg-timecut-800 border border-timecut-700 rounded-lg px-3 py-2">日记功能未开启，可在「系统设置」中开启。开启后每天自动生成前一天日记。</div>'}
       ${status.running ? '<div class="mb-4 flex items-center gap-2 text-xs text-accent-400"><div class="animate-spin w-4 h-4 border-2 border-accent-500 border-t-transparent rounded-full"></div>正在生成日记：' + (status.current || status.date || '') + '</div>' : ''}
       ${items.length ? `
       <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
         ${items.map(d => `
           <div class="bg-timecut-800 rounded-xl border border-timecut-700 p-4 cursor-pointer hover:border-accent-500/60 transition-colors" onclick="openDiary('${d.date}')">
             <div class="text-sm font-medium text-timecut-200 mb-1">${d.date}</div>
             <div class="text-xs text-timecut-500 leading-relaxed line-clamp-3" style="display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${d.preview || '（空）'}</div>
           </div>`).join('')}
       </div>` : '<div class="text-timecut-500 text-center py-16 bg-timecut-800 rounded-xl border border-timecut-700">暂无日记，点击右上角「生成日记」分析最近的录像</div>'}
     `;
     // 生成中时轮询状态，完成后刷新
     if (status.running) {
       clearTimeout(diaryPollTimer);
       diaryPollTimer = setTimeout(pollDiaryStatus, 1500);
     }
   } catch (e) { el.innerHTML = `<div class="text-red-400 text-center py-20">加载失败: ${e.message}</div>`; }
 }

 let diaryPollTimer = null;

 async function pollDiaryStatus() {
   try {
     const status = await API.get('/api/diary/status');
     const page = location.hash.slice(1) || 'dashboard';
     if (!status.running) {
       toast(status.message || '日记生成完成', status.error ? 'error' : 'success');
       // 仅停留在日记页时刷新，避免覆盖其他页面内容
       if (page === 'diary') renderDiary(document.getElementById('page-content'));
       return;
     }
     if (page === 'diary') renderDiary(document.getElementById('page-content'));
   } catch (e) { /* 忽略 */ }
 }

 window.triggerDiary = async function() {
   try {
     const res = await fetch('/api/diary/trigger', { method: 'POST' });
     const data = await res.json();
     if (data.status === 'ok') {
       toast(data.message || '已开始生成日记', 'success');
       openJobPanel('diary');
       renderDiary(document.getElementById('page-content'));
     } else {
       toast(data.message || '触发失败', 'error');
     }
   } catch (e) { toast(`触发失败: ${e.message}`, 'error'); }
 };

 window.openDiary = async function(date) {
   try {
     const d = await API.get(`/api/diary/${date}`);
     let modal = document.getElementById('diary-modal');
     if (!modal) {
       modal = document.createElement('div');
       modal.id = 'diary-modal';
       modal.className = 'fixed inset-0 z-50 hidden';
       modal.innerHTML = `
         <div class="absolute inset-0 bg-black/80" onclick="closeDiary()"></div>
         <div class="relative z-10 max-w-2xl mx-auto h-full flex items-center p-4">
           <div class="w-full bg-timecut-900 rounded-xl border border-timecut-700 overflow-hidden flex flex-col h-[85vh]">
             <div class="flex items-center justify-between px-4 py-3 border-b border-timecut-700">
               <span class="text-sm text-timecut-200">日记</span>
               <button onclick="closeDiary()" class="text-timecut-500 hover:text-timecut-300 text-lg leading-none px-1">✕</button>
             </div>
             <div class="flex-1 overflow-y-auto p-5" id="diary-body"></div>
           </div>
         </div>`;
       document.body.appendChild(modal);
     }
     document.getElementById('diary-body').innerHTML = `
       <div class="text-sm text-timecut-400 mb-4">${d.date}</div>
       <div class="text-timecut-200 text-[15px] leading-8 whitespace-pre-wrap">${escapeHtml(d.content || '（空）')}</div>`;
     modal.classList.remove('hidden');
   } catch (e) { toast(`加载日记失败: ${e.message}`, 'error'); }
 };

 window.closeDiary = function() {
   const modal = document.getElementById('diary-modal');
   if (modal) modal.classList.add('hidden');
 };
 
 // ══════════ 系统设置 ══════════
function toggleHtml(id, fn, on) {
  return `<button id="${id}" onclick="${fn}()" class="toggle ${on ? 'on' : ''}" role="switch" aria-checked="${!!on}"><span></span></button>`;
}
function flipToggle(id) {
  const btn = document.getElementById(id);
  if (!btn) return;
  btn.classList.toggle('on');
  btn.setAttribute('aria-checked', btn.classList.contains('on'));
}
async function renderSettings(el) {
  el.innerHTML = '<div class="text-center py-20" style="color:#c3c6ea"><div class="animate-spin w-8 h-8 border-2 border-t-transparent rounded-full mx-auto mb-3" style="border-color:#7c6cff;border-top-color:transparent"></div>加载中...</div>';
  try {
    const [s, g] = await Promise.all([
      API.get('/api/settings'),
      API.get('/api/settings/go2rtc/streams').catch(() => ({streams: [], error: 'go2rtc 不可用'})),
    ]);
    const vaapi = (s.ffmpeg_hwaccel || '').toLowerCase() === 'vaapi';
    el.innerHTML = `
    <div class="set-grid">
      <!-- 摄像头与直播 -->
      <div class="glass set-card">
        <div class="set-head"><h3>摄像头与直播</h3><span class="pill ${g.streams.some(st => st.online) ? 'p-ok' : 'p-warn'}">${g.streams.some(st => st.online) ? '流在线' : '流离线'}</span></div>
        <div class="set-desc">go2rtc 负责实时直播；录像由摄像机转存 + 面板整理进入 recordings，这里不用填也能生成精华。</div>
        <div class="field"><label>摄像头名称</label><input id="s-name" class="inp" value="${escapeHtml(s.camera_name || '')}"></div>
        <div class="field"><label>RTSP 地址</label><input id="s-rtsp" class="inp font-mono" value="${escapeHtml(s.camera_rtsp_url || '')}" placeholder="rtsp://user:password@ip:554/stream">
        <div class="hint">仅 RTSP 录制 / 直播取流时需要；瘦身模式下可留空。</div></div>
        <div class="field">
          <div class="flex items-center justify-between mb-2">
            <label style="margin:0">go2rtc 视频流</label>
            <div class="flex gap-2">
              <button onclick="openGo2RtcAdd()" class="grad-btn text-xs px-3 py-1.5">＋ 添加摄像头</button>
              <button onclick="refreshGo2RtcStreams()" class="ghost-btn">刷新</button>
            </div>
          </div>
          <div class="space-y-2" style="max-height:220px;overflow-y:auto;padding-right:4px">
            ${g.streams.map(st => {
              const inUse = !!s.camera_rtsp_url && s.camera_rtsp_url.endsWith('/' + st.name);
              return `
              <div class="stream-item">
                <div class="min-w-0">
                  <div class="text-[13px] flex items-center gap-2">${escapeHtml(st.name)} <span class="pill ${st.online ? 'p-ok' : 'p-warn'}">${st.online ? '在线' : '离线'}</span></div>
                  <div class="text-[11px] font-mono truncate" style="color:#aeb2dc">${escapeHtml(st.rtsp_url)}</div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  <button onclick="deleteGo2RtcStream('${escapeHtml(st.name)}')" class="ghost-btn" style="padding:5px 8px" title="删除该视频流">🗑</button>
                  ${inUse ? '<span class="pill p-ok">使用中</span>' : `<button onclick="useGo2RtcStream('${escapeHtml(st.rtsp_url)}')" class="grad-btn text-xs px-3 py-1.5">使用</button>`}
                </div>
              </div>`;
            }).join('')}
            ${!g.streams.length ? `<div class="text-xs text-center py-3" style="color:#c3c6ea">${g.error ? '⚠ ' + escapeHtml(g.error) : '暂无 go2rtc 视频流'}</div>` : ''}
          </div>
        </div>
      </div>

      <!-- 系统与功能开关 -->
      <div class="glass set-card">
        <div class="set-head"><h3>系统与功能开关</h3><span class="pill p-run">瘦身模式</span></div>
        <div class="set-desc">默认只做「每天扫录像拼精华」；录制和日记按需开启，平时零占用。</div>
        <div class="switch-row">
          <div><div class="sw-label">RTSP 录制</div><div class="sw-hint">关：不录制、不周期扫描，生成前按需扫一次。改动后重启容器生效。</div></div>
          ${toggleHtml('s-recording-toggle', 'toggleRecordingEnabled', s.recording_enabled)}
        </div>
        <div class="switch-row">
          <div><div class="sw-label">日记</div><div class="sw-hint">关：导航隐藏、不跑 AI 日记分析。开启需同时配大模型。</div></div>
          ${toggleHtml('s-diary-toggle', 'toggleDiary', s.diary_enabled)}
        </div>
        <div class="switch-row">
          <div><div class="sw-label">空镜头粗扫跳过</div><div class="sw-hint">开：只解关键帧判静止，空文件跳过精扫，分析大幅提速。关：每文件全量精扫。</div></div>
          ${toggleHtml('s-coarse-toggle', 'toggleCoarse', s.coarse_scan_enabled !== false)}
        </div>
        <div class="switch-row">
          <div><div class="sw-label">分析结果缓存</div><div class="sw-hint">开：scene/YOLO 结果落盘，补生成和重跑免重复分析。</div></div>
          ${toggleHtml('s-cache-toggle', 'toggleAnalysisCache', s.analysis_cache_enabled !== false)}
        </div>
        <div class="switch-row">
          <div><div class="sw-label">硬件解码</div><div class="sw-hint">${vaapi ? 'VAAPI 硬解已启用（.env 配置），场景检测走 GPU。' : '当前 CPU 解码；在 .env 设 TIMECUT_FFMPEG_HWACCEL=vaapi 并直通 /dev/dri 后重启生效。'}</div></div>
          <span class="pill ${vaapi ? 'p-ok' : 'p-warn'}">${vaapi ? 'VAAPI' : 'CPU'}</span>
        </div>
        <div class="field" style="margin-top:12px"><label>日记每日分析片段数</label>
          <input id="s-diary-max" type="number" min="5" max="200" class="inp inp-num" value="${s.diary_max_segments ?? 50}">
          <div class="hint">每个片段 1 次模型调用，日记关闭时不生效。</div></div>
      </div>

      <!-- 精华生成 -->
      <div class="glass set-card">
        <div class="set-head"><h3>精华生成</h3><span class="pill ${s.highlight_enabled ? 'p-ok' : 'p-warn'}">${s.highlight_enabled ? '每天 ' + escapeHtml(s.highlight_schedule_time || '') : '已关闭'}</span></div>
        <div class="set-desc">每天定时分析前一天录像，拼出精华视频并通知。</div>
        <div class="switch-row">
          <div><div class="sw-label">自动生成</div><div class="sw-hint">到点自动生成昨日精华，缺失自检另行提醒。</div></div>
          ${toggleHtml('s-highlight-toggle', 'toggleHighlight', s.highlight_enabled)}
        </div>
        <div class="switch-row">
          <div><div class="sw-label">只保留有人画面</div><div class="sw-hint">YOLO 人物检测，无人时自动回退运动模式。</div></div>
          ${toggleHtml('s-yolo-toggle', 'toggleYolo', s.yolo_enabled !== false)}
        </div>
        <div class="field-row" style="margin-top:12px">
          <div class="field"><label>每日生成时间</label><input id="s-hl-time" type="time" class="inp" value="${s.highlight_schedule_time}"></div>
          <div class="field"><label>精华时长（分钟）</label><input id="s-hl-duration" type="number" min="1" max="30" class="inp" value="${s.highlight_duration_minutes}"></div>
          <div class="field"><label>单段最多（秒）</label><input id="s-hl-seg" type="number" min="5" max="120" class="inp" value="${s.highlight_max_segment_seconds ?? 20}"><div class="hint">超长片段截取运动最密集段。</div></div>
          <div class="field"><label>每小时最多片段</label><input id="s-hl-perhour" type="number" min="1" max="10" class="inp" value="${s.highlight_max_segments_per_hour ?? 2}"><div class="hint">让精华分散到全天。</div></div>
        </div>
        <div class="field"><label>运动检测灵敏度 <span id="sens-value" class="pill p-run" style="margin-left:4px">${s.detection_sensitivity}</span></label>
          <div class="flex items-center gap-3"><span class="text-[11px]" style="color:#aeb2dc">迟钝</span>
          <input id="s-sensitivity" type="range" min="1" max="100" class="slider" value="${s.detection_sensitivity}">
          <span class="text-[11px]" style="color:#aeb2dc">灵敏</span></div></div>
        <div class="field"><label>精华筛选方式</label>
          <div class="seg">
            <label><input type="radio" name="s-ai-mode" id="s-ai-off" ${!s.ai_enabled ? 'checked' : ''} onchange="toggleAiConfig()">系统自动（运动检测）</label>
            <label><input type="radio" name="s-ai-mode" id="s-ai-on" ${s.ai_enabled ? 'checked' : ''} onchange="toggleAiConfig()">大模型识别</label>
          </div>
        </div>
        <div id="ai-config" class="${s.ai_enabled ? '' : 'hidden'}">
          <div class="field"><label>API 地址（OpenAI 兼容）</label><input id="s-ai-url" class="inp" value="${escapeHtml(s.ai_base_url || '')}" placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"></div>
          <div class="field-row">
            <div class="field"><label>模型 ID</label><input id="s-ai-model" class="inp" value="${escapeHtml(s.ai_model || '')}" placeholder="qwen-vl-plus"></div>
            <div class="field"><label>最大分析片段数</label><input id="s-ai-max" type="number" min="1" max="50" class="inp" value="${s.ai_max_segments ?? 20}"></div>
          </div>
          <div class="field"><label>API Key</label><input id="s-ai-key" type="password" class="inp" value="${escapeHtml(s.ai_api_key || '')}" placeholder="sk-...">
          <div class="hint">对运动片段抽帧调用多模态模型判断画面价值，只分析分数最高的片段控制成本。</div></div>
          <div class="flex items-center gap-3">
            <button onclick="testAiConnection()" class="ghost-btn">测试连接</button>
            <span id="ai-test-result" class="text-xs" style="color:#c3c6ea"></span>
          </div>
        </div>
      </div>

      <!-- 通知 -->
      <div class="glass set-card">
        <div class="set-head"><h3>通知</h3><span class="pill ${(s.notify_serverchan_configured || s.notify_webhook_configured) ? 'p-ok' : 'p-warn'}">${(s.notify_serverchan_configured || s.notify_webhook_configured) ? '已配置' : '未配置'}</span></div>
        <div class="set-desc">精华生成成功 / 失败 / 缺失时推送。密钥在 NAS 的 .env 里配置，界面只显示状态、不回传密钥。</div>
        <div class="kv-row"><span>Server酱（微信）</span><span class="pill ${s.notify_serverchan_configured ? 'p-ok' : 'p-warn'}">${s.notify_serverchan_configured ? '已配置' : '未配置'}</span></div>
        <div class="kv-row"><span>Webhook</span><span class="pill ${s.notify_webhook_configured ? 'p-ok' : 'p-warn'}">${s.notify_webhook_configured ? '已配置' : '未配置'}</span></div>
        <div class="kv-row"><span>缺失自检</span><span>每天 07:00 检查并提醒</span></div>
        <div class="hint" style="font-size:11px;color:#aeb2dc;line-height:1.6;margin-top:8px">配置方法见仓库 docs/通知配置.md：在 .env 填 SERVERCHAN_SENDKEY 后重启容器。</div>

        <div class="set-head" style="margin-top:20px"><h3>录像保留</h3></div>
        <div class="field-row">
          <div class="field"><label>保留天数</label><input id="s-retention" type="number" min="1" max="365" class="inp" value="${s.recording_retention_days}"><div class="hint">超过天数的旧录像自动删除。</div></div>
          <div class="field"><label>分段时长（分钟）</label><input id="s-segment" type="number" min="5" max="1440" class="inp" value="${s.recording_segment_minutes}"><div class="hint">仅 RTSP 录制开启时生效。</div></div>
          <div class="field"><label>录制间隔（分钟）</label><input id="s-interval" type="number" min="0" max="1440" class="inp" value="${s.recording_interval_minutes ?? 0}"><div class="hint">0 = 连续录制。</div></div>
          <div class="field"><label>录制时段</label>
            <div class="flex items-center gap-2"><input id="s-start-time" type="time" class="inp" value="${s.recording_start_time || '00:00'}"><span style="color:#aeb2dc">至</span><input id="s-end-time" type="time" class="inp" value="${s.recording_end_time || '23:59'}"></div>
            <div class="hint">支持跨午夜，如 22:00 至 06:00。</div></div>
        </div>
      </div>
    </div>
    <div class="save-bar">
      <button onclick="saveSettings()" class="grad-btn px-7 py-2.5 text-sm shadow-lg">保存设置</button>
    </div>`;
    document.getElementById('s-sensitivity')?.addEventListener('input', function() {
      document.getElementById('sens-value').textContent = this.value;
    });
  } catch (e) { el.innerHTML = `<div class="text-center py-20" style="color:#ff9c9c">加载失败: ${escapeHtml(e.message)}</div>`; }
}

window.toggleHighlight = function() { flipToggle('s-highlight-toggle'); };
window.toggleRecordingEnabled = function() { flipToggle('s-recording-toggle'); };
window.toggleDiary = function() { flipToggle('s-diary-toggle'); };
window.toggleYolo = function() { flipToggle('s-yolo-toggle'); };
window.toggleCoarse = function() { flipToggle('s-coarse-toggle'); };
window.toggleAnalysisCache = function() { flipToggle('s-cache-toggle'); };

window.toggleAiConfig = function() {
  const cfg = document.getElementById('ai-config');
  if (cfg) cfg.classList.toggle('hidden', !document.getElementById('s-ai-on').checked);
};

window.testAiConnection = async function() {
  const result = document.getElementById('ai-test-result');
  const url = document.getElementById('s-ai-url')?.value;
  const key = document.getElementById('s-ai-key')?.value;
  if (!url) { result.textContent = '✗ 请先填写 API 地址'; result.className = 'text-xs text-red-400'; return; }
  if (!key) { result.textContent = '✗ 请先填写 API Key'; result.className = 'text-xs text-red-400'; return; }
  result.textContent = '测试中...';
  result.className = 'text-xs text-timecut-500';
  try {
    const res = await fetch('/api/settings/ai/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ai_base_url: url,
        ai_model: document.getElementById('s-ai-model')?.value,
        ai_api_key: key,
      }),
    });
    const data = await res.json();
    if (data.status === 'ok') {
      result.textContent = '✓ ' + data.message;
      result.className = 'text-xs text-green-400';
    } else {
      result.textContent = '✗ ' + (data.message || '测试失败');
      result.className = 'text-xs text-red-400';
    }
  } catch (e) {
    result.textContent = '✗ 测试失败: ' + e.message;
    result.className = 'text-xs text-red-400';
  }
};
 
 window.useGo2RtcStream = async function(rtsp) {
  const input = document.getElementById('s-rtsp');
  if (!input) return;
  input.value = rtsp;
  toast('已选用 go2rtc 视频流，正在保存...', 'info');
  await saveSettings();
};

window.deleteGo2RtcStream = async function(name) {
  if (!await showConfirm({ title: '删除视频流', message: `确定删除视频流「<b>${escapeHtml(name)}</b>」？`, confirmText: '删除', danger: true })) return;
  try {
    const res = await API.del(`/api/settings/go2rtc/streams/${encodeURIComponent(name)}`);
    if (res.status === 'error') { toast(res.message || '删除失败', 'error'); return; }
    toast(res.message || `已删除视频流「${name}」`, 'success');
    setTimeout(() => renderSettings(document.getElementById('page-content')), 800);
  } catch (e) { toast(`删除失败: ${e.message}`, 'error'); }
};

// ══════════ 添加摄像头向导（本地中文版）══════════
function openGo2RtcAdd() {
  let modal = document.getElementById('go2rtc-add-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'go2rtc-add-modal';
    modal.className = 'fixed inset-0 z-50 hidden';
    modal.innerHTML = `
      <div class="absolute inset-0 bg-black/80" onclick="closeGo2RtcAdd()"></div>
      <div class="relative z-10 max-w-3xl mx-auto h-full flex items-center p-4">
        <div class="w-full bg-timecut-900 rounded-xl border border-timecut-700 overflow-hidden flex flex-col h-[92vh] max-h-[92vh]">
          <div class="flex items-center justify-between px-4 py-3 border-b border-timecut-700">
            <span class="text-sm text-timecut-200">添加摄像头</span>
            <button onclick="closeGo2RtcAdd()" class="text-timecut-500 hover:text-timecut-300 text-lg leading-none">✕</button>
          </div>
          <iframe id="go2rtc-add-frame" class="flex-1 w-full border-0 min-h-0" src="/add-camera.html"></iframe>
        </div>
      </div>`;
    document.body.appendChild(modal);
  }
  const frame = document.getElementById('go2rtc-add-frame');
  // 避免重复设置 src 导致页面重复加载
  if (frame.getAttribute('src') !== '/add-camera.html') {
    frame.src = '/add-camera.html';
  }
  modal.classList.remove('hidden');
}

window.closeGo2RtcAdd = function() {
  const modal = document.getElementById('go2rtc-add-modal');
  if (modal) modal.classList.add('hidden');
};

// 监听添加向导的完成消息：自动填入 RTSP 地址并保存
window.addEventListener('message', async (e) => {
  if (!e.data || e.data.type !== 'stream-added') return;
  const input = document.getElementById('s-rtsp');
  if (input) input.value = e.data.rtsp;
  toast(`已添加摄像头「${e.data.name}」，正在应用配置...`, 'success');
  closeGo2RtcAdd();
  setTimeout(() => saveSettings(), 300);
});

window.refreshGo2RtcStreams = function() {
  toast('正在刷新视频流...', 'info');
  renderSettings(document.getElementById('page-content'));
};

window.saveSettings = async function() {
   const data = {
     camera_name: document.getElementById('s-name')?.value,
     camera_rtsp_url: document.getElementById('s-rtsp')?.value,
     recording_retention_days: parseInt(document.getElementById('s-retention')?.value),
     recording_segment_minutes: parseInt(document.getElementById('s-segment')?.value),
     recording_interval_minutes: parseInt(document.getElementById('s-interval')?.value) || 0,
     recording_start_time: document.getElementById('s-start-time')?.value || '00:00',
     recording_end_time: document.getElementById('s-end-time')?.value || '23:59',
     recording_enabled: document.getElementById('s-recording-toggle')?.classList.contains('on') || false,
     highlight_enabled: document.getElementById('s-highlight-toggle')?.classList.contains('on'),
     highlight_duration_minutes: parseInt(document.getElementById('s-hl-duration')?.value),
     highlight_max_segment_seconds: parseInt(document.getElementById('s-hl-seg')?.value) || 20,
     highlight_max_segments_per_hour: parseInt(document.getElementById('s-hl-perhour')?.value) || 2,
     yolo_enabled: document.getElementById('s-yolo-toggle')?.classList.contains('on'),
     coarse_scan_enabled: document.getElementById('s-coarse-toggle')?.classList.contains('on'),
     analysis_cache_enabled: document.getElementById('s-cache-toggle')?.classList.contains('on'),
     highlight_schedule_time: document.getElementById('s-hl-time')?.value,
     detection_sensitivity: parseInt(document.getElementById('s-sensitivity')?.value),
     ai_enabled: document.getElementById('s-ai-on')?.checked,
     ai_base_url: document.getElementById('s-ai-url')?.value,
     ai_model: document.getElementById('s-ai-model')?.value,
     ai_api_key: document.getElementById('s-ai-key')?.value,
     ai_max_segments: parseInt(document.getElementById('s-ai-max')?.value) || 20,
    diary_enabled: document.getElementById('s-diary-toggle')?.classList.contains('on') || false,
    diary_max_segments: parseInt(document.getElementById('s-diary-max')?.value) || 50,
   };
   try {
     await API.put('/api/settings', data);
     toast('设置已保存', 'success');
     // 如果是 RTSP 地址变了，触发录制重启
     if (data.camera_rtsp_url && data.recording_enabled) {
       await API.post('/api/settings/restart-recording');
       toast('录制已重启', 'info');
     }
     updateStatus();
   } catch (e) { toast(`保存失败: ${e.message}`, 'error'); }
 };
 
 // ══════════ 视频播放器 ══════════
const PLAYER_MODAL_HTML = `
<div id="player-modal" class="fixed inset-0 z-50 hidden">
  <div class="absolute inset-0 bg-black/80" onclick="closePlayer()"></div>
  <div class="relative z-10 max-w-5xl mx-auto h-full flex items-center p-4">
    <div class="w-full bg-timecut-900 rounded-xl border border-timecut-700 overflow-hidden">
      <div class="flex items-center justify-between px-4 py-3 border-b border-timecut-700">
        <span class="text-sm text-timecut-200" id="player-title">播放录像</span>
        <button onclick="closePlayer()" class="text-timecut-500 hover:text-timecut-300">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="bg-black">
        <video id="player-video" class="w-full max-h-[70vh]" controls autoplay playsinline></video>
      </div>
    </div>
  </div>
</div>`;

document.body.insertAdjacentHTML('beforeend', PLAYER_MODAL_HTML);

window.playRecording = function(id, timeStr) {
  const modal = document.getElementById('player-modal');
  const video = document.getElementById('player-video');
  const title = document.getElementById('player-title');
  title.textContent = `录像 - ${timeStr || '未知时间'}`;
  video.src = `/api/recordings/play/${id}`;
  video.load();
  modal.classList.remove('hidden');
};

window.closePlayer = function() {
  const modal = document.getElementById('player-modal');
  const video = document.getElementById('player-video');
  video.pause();
  video.src = '';
  modal.classList.add('hidden');
};

// ══════════ 初始化 ══════════
document.addEventListener('DOMContentLoaded', () => {
  const page = location.hash.slice(1) || 'dashboard';
  if (PAGES.includes(page)) navigate(page); else navigate('dashboard');
  updateStatus();
  updateClock();
});
