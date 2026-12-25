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
