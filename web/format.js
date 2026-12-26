export const safe = value => String(value ?? '—').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const href = (...parts) => '#/' + parts.map(encodeURIComponent).join('/');
export const deviceHref = id => '#devices/' + encodeURIComponent(id);
export const finite = value => typeof value === 'number' && Number.isFinite(value);
export const bounded = (value, max = 100) => Math.min(max, Math.max(0, Number(value) || 0));
export const percent = (value, target) => target > 0 ? bounded(100 * (value || 0) / target) : 0;
const number = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 1});
export const fmt = value => value == null ? '—' : number.format(value);
export const pct = value => finite(value) ? fmt(value) + '%' : '—';
export const quality = observation => observation?.quality || 'unknown';
export const pill = (kind, label) => '<span class="pill ' + safe(kind) + '">' + safe(label) + '</span>';
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit',
  minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
export const shortDate = value => value && !Number.isNaN(Date.parse(value)) ? clock.format(new Date(value)) : '—';
export const bytes = value => {
  if (!finite(value)) return '—';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let size = value, unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return fmt(size) + ' ' + units[unit];
};
export const isCluster = device => device.kind === 'Slurm';
export const roleLabels = { reported: '运行中', no_signal: '无活动信号', unknown: '未核实',
  batch_finished: '批次结束', updated: '已汇总' };
export const jobLabels = {running:'运行', queued:'排队', failed:'失败', done:'完成', complete:'完成'};

// Shared navigation and presence ratios used by every task/project view.
export function hierarchyTiles(parts) {
  const visible = parts.filter(([label]) => label);
  return '<ol class="hierarchy-tiles">'
    + visible.map(([label, url, id], index) => {
      const current = index === visible.length - 1;
      const content = '<span data-crumb-label>' + safe(label) + '</span>';
      return '<li' + (id ? ' id="' + safe(id) + '"' : '') + '>'
        + (url && !current ? '<a href="' + safe(url) + '">' + content + '</a>'
          : '<span class="nav-current" aria-current="page">' + content + '</span>') + '</li>';
    }).join('') + '</ol>';
}

export function signalBadge({mark, tone, amount}) {
  return '<span class="cell-signal ' + safe(tone || 'unknown') + '" data-signal="' + safe(mark) + '">'
    + safe(mark + fmt(amount)) + '</span>';
}

export function signalLegend(entries, label = '矩阵状态与代号') {
  return '<ul class="signal-legend" aria-label="' + safe(label) + '">'
    + entries.map(({mark, title, tone}) => '<li>'
      + (mark ? '<code class="cell-signal ' + safe(tone || 'unknown') + '" data-signal-code="' + safe(mark) + '">' + safe(mark) + '</code>'
        : '<i class="swatch ' + safe(tone || 'unknown') + '" aria-hidden="true"></i>')
      + '<span>' + safe(title) + '</span></li>').join('') + '</ul>';
}

export function matrixLegendRow(title, entries) {
  return entries.length ? '<div class="key-row"><span class="key-row-title">' + safe(title) + '</span>'
    + signalLegend(entries,title) + '</div>' : '';
}

export function progressFillAttributes(done, running, target) {
  if (!(target > 0)) return '';
  const filled = percent(done,target);
  const activeEnd = bounded(filled + percent(running,target));
  return ' data-progress-fill style="--done:' + filled + '%;--active-end:' + activeEnd + '%"';
}

export function presenceRatio(counts = {}, totalHint = 0) {
  const count = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  const present = count(counts.present);
  const running = count(counts.running);
  const total = Math.max(present + running + count(counts.missing), count(totalHint));
  const missing = total - present - running;
  return {present, running, missing, total,
    presentEnd: total ? 100 * present / total : 0,
    activeEnd: total ? 100 * (present + running) / total : 0};
}

// CSS-hidden split panes do not cause a browser visibilitychange.
export function viewPaused() {
  return document.hidden || Boolean(window.wwPane?.suspended);
}
export function onViewActivity(handler, options) {
  document.addEventListener('visibilitychange',handler,options);
  document.addEventListener('ww-pane-visibility',handler,options);
}
export function waitForView() {
  return new Promise(resolve=>{
    const controller=new AbortController();
    function resume(){
      if(viewPaused()) return;
      controller.abort();
      resolve();
    }
    onViewActivity(resume,{signal:controller.signal});
    resume();
  });
}

// A short set stays one click away. Larger sets keep project boundaries
// visible, with the current group first in a keyboard-accessible popover.
export function taskMenu(items, current, labels = {}) {
  if (!current || items.length < 2) return '';
  const groups = new Map();
  for (const t of [current, ...items]) {
    const id=t.project_id || '';
    if(!groups.has(id)) groups.set(id,[]);
  }
  for (const t of items) groups.get(t.project_id || '').push(t);
  const related=groups.get(current.project_id || '');
  const name=t=>t.nav_title || t.title || t.id;
  const category=(t,id)=>{
    const normalized=s=>String(s||'').toLowerCase().replace(/[\s\-–—_]+/g,'');
    const label=normalized(t.category);
    return label && label!==normalized(id) && label!==normalized(labels[id]) && label!==normalized(name(t))
      ? '<small>'+safe(t.category)+'</small>' : '';
  };
  const tab=t=>`<a href="${href(t.id)}"${t.id===current.id?' aria-current="page"':''}>${safe(name(t))}</a>`;
  if (groups.size===1 && items.length<=4 && items.every(t=>name(t).length<=22))
    return '<nav class="tasknav lite-links task-switch" aria-label="切换任务">'+items.map(tab).join('')+'</nav>';
  const pages=[...groups].map(([id,tasks])=>`<section>
    <h3>${safe(labels[id]||id||(groups.size>1?'未分组':'本项目任务'))} <span>${tasks.length}</span></h3>
    ${tasks.map(t=>`<a href="${href(t.id)}" ${t.id===current.id?'aria-current="page"':''}>
      <span>${safe(name(t))}${category(t,id)}</span>
      ${t.id===current.id?'<span aria-hidden="true">✓</span>':''}</a>`).join('')}
  </section>`).join('');
  const peers=related.filter(t=>t.id!==current.id);
  return `<nav class="task-strip" aria-label="任务导航">
    <button type="button" data-task-picker aria-controls="ww-task-menu" aria-expanded="false" aria-label="切换任务，共 ${items.length} 项">
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" aria-hidden="true">
        <path d="M7 5h10M7 10h10M7 15h10M3 5h.2M3 10h.2M3 15h.2"/></svg>
      切换任务<span>${items.length}</span><i aria-hidden="true"></i>
    </button>
    ${groups.size>1 && current.project_id?`<a class="task-owner" title="${safe(labels[current.project_id]||current.project_id)}" href="#projects?project=${encodeURIComponent(current.project_id)}&amp;view=tasks">本项目任务<small>${related.length} 项</small></a>`:''}
    ${peers.length&&peers.length<=3?' <div class="task-peers">'+peers.map(tab).join('')+'</div>':''}
    <template data-task-options>${pages}</template>
  </nav>`;
}
