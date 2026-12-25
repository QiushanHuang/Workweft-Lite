// Read-only views over the same observer snapshot as the board. No polling or saved view state.
import {deviceHref, finite, fmt, href, isCluster, pct, safe, shortDate} from './format.js';

const list = rows => Array.isArray(rows) ? rows : [];
const count = n => Number.isSafeInteger(n) && n >= 0;
const valid = row => count(row?.done) && count(row.target) && row.target > 0 && row.done <= row.target;
const rate = row => 100 * row.done / row.target;
const amount = row => [row.done,row.target].map(n => count(n) ? fmt(n) : '—').join(' / ');
const label = row => row.title || row.id;
const time = at => typeof at === 'string' && finite(Date.parse(at)) ? shortDate(at) : '时间待核';
const warnings = new Map([['stale','旧快照'],['partial','部分数据'],['unknown','状态待核']]);
const warning = row => warnings.get(row.quality) || '';
const ratio = value => value >= 99.95 && value < 100 ? '<100%' : value > 0 && value < .05 ? '<0.1%' : pct(value);
const selected = (rows, source) => list(rows).filter(row => row?.id && (!source || row.id === source));
const link = (url,text) => '<a class="wc-link" href="' + safe(url) + '">' + safe(text) + ' ↗</a>';
const empty = text => '<span class="wc-empty"><span aria-hidden="true"></span>' + safe(text) + '</span>';

function choice(i,html,mini,attrs = '') {
  if (mini) return '<span class="wc-choice">' + html + '</span>';
  return '<button class="wc-choice" type="button" data-wc-pick="' + i + '" aria-pressed="' + (i===0) + '" '
    + attrs + '>' + html + '</button>';
}

function detail(row,cpu) {
  return [label(row), cpu ? 'CPU ' + cpuText(row) : (valid(row) ? amount(row) : '完成率待核'),
    warning(row), time(row.observed_at)].filter(Boolean).join(' · ');
}

function measure(row,i,html,mini,cpu) {
  const title = safe(label(row));
  if (mini) return choice(i,'<span class="wc-name">' + title + '</span>' + html,true);
  const url = cpu ? deviceHref(row.id) : href(row.id);
  const note = safe(detail(row,cpu));
  const name = '<a class="wc-name" href="' + safe(url) + '" aria-label="' + (cpu?'设备详情':'任务详情') + ' · '
    + title + '">' + title + '</a>';
  const button = choice(i,html,false,'aria-label="' + note + (cpu || !valid(row) ? '' : ' · ' + safe(ratio(rate(row)))) + '"');
  return '<span class="wc-measure" data-wc-detail="' + note + '">' + (cpu ? button+name : name+button) + '</span>';
}

function footnote(row,cpu) {
  return '<span class="wc-foot" data-wc-foot>' + safe(detail(row,cpu)) + '</span>';
}

function comparison(rows,mini) {
  if (!rows.length) return empty('暂无任务完成率');
  return '<span class="wc-bars">' + (mini ? rows.slice(0,3) : rows).map((row,i) => {
    const ok = valid(row), value = ok ? rate(row) : null;
    const metric = ok ? ratio(value) : '待核';
    return measure(row,i,(!mini ? '<span class="wc-count">' + safe(amount(row)) + '</span>' : '')
      + '<strong>' + safe(metric) + '</strong>'
      + '<span aria-hidden="true" class="wc-track' + (ok ? '' : ' wc-unknown') + '">'
      + (ok ? '<span style="width:' + value + '%"></span>' : '') + '</span>'
      + (warning(row) && !mini ? '<span class="wc-warning">' + safe(warning(row)) + '</span>' : ''),
      mini,false);
  }).join('') + '</span>' + (mini ? '' : footnote(rows[0],false));
}

const cpuText = row => finite(row.cpu) && row.cpu >= 0 && row.cpu <= 100 ? pct(row.cpu) : '暂无';
function resources(devices,mini) {
  const rows = devices.filter(d => !d.cluster && !isCluster(d) && !/^hpc[-_ ]?\d+$/i.test(d.id));
  if (!rows.length) return empty(devices.length ? 'HPC 仅展示调度信息' : '暂无设备 CPU 读数');
  return '<span class="wc-columns">' + (mini ? rows.slice(0,5) : rows).map((row,i) => {
    const metric = cpuText(row), ok = metric !== '暂无';
    return measure(row,i,'<strong>' + metric + '</strong><span aria-hidden="true" class="wc-stem'
      + (ok ? '' : ' wc-unknown') + '">' + (ok ? '<span style="height:' + row.cpu + '%"></span>' : '')
      + '</span>',mini,true);
  }).join('') + '</span>' + (mini ? '' : footnote(rows[0],true));
}

function distribution({coverage,project},mini) {
  const parts = [['有数据',coverage?.present],['运行中',coverage?.running],['索引缺失',coverage?.missing]];
  if (!parts.every(([,n]) => count(n))) return empty('暂无完整覆盖统计');
  const total = parts.reduce((n,[,v]) => n + v,0);
  if (!total) return empty('暂无覆盖记录');
  let start = 0;
  const ring = parts.map(([,n],i) => {
    if (!n) return '';
    const length = 100 * n / total;
    const arc = '<circle data-wc-sector="' + i + '" cx="50" cy="50" r="43" pathLength="100" '
      + 'stroke-dasharray="' + length + ' 100" stroke-dashoffset="-' + start + '"></circle>';
    start += length;
    return arc;
  }).join('');
  const legend = parts.map(([name,n],i) => choice(i,'<span class="wc-dot" aria-hidden="true"></span>'
    + '<span class="wc-key">' + name + '</span><strong>' + fmt(n) + '</strong>'
    + '<span class="wc-share">' + safe(ratio(100*n/total)) + '</span>',mini)).join('');
  return '<span class="wc-donut"><span class="wc-ring"><svg viewBox="0 0 100 100" aria-hidden="true">'
    + ring + '</svg><span class="wc-center" aria-hidden="true"><strong>' + safe(ratio(100*coverage.present/total))
    + '</strong><span>有数据</span></span></span><span class="wc-keys">' + legend + '</span></span>'
    + (mini ? '' : '<span class="wc-foot">共 ' + fmt(total) + ' 条 · ' + safe(time(coverage.observed_at))
      + link(project ? '#projects/' + encodeURIComponent(project) : '#projects','项目详情') + '</span>');
}

// Preserve elapsed time and changes of target. A current publication at the same instant replaces
// its historical copy. Missing time never becomes "now", and a single point never becomes a line.
function observations(task) {
  const byTime = new Map();
  for (const point of [...list(task.history),{at:task.observed_at,done:task.done,target:task.target}]) {
    if (!valid(point) || typeof point.at !== 'string') continue;
    const at = Date.parse(point.at);
    if (finite(at)) byTime.set(at,{at, done:point.done, target:point.target});
  }
  if (!valid(task) && typeof task.observed_at==='string') byTime.delete(Date.parse(task.observed_at));
  return [...byTime.values()].sort((a,b) => a.at - b.at);
}

const stamp = point => shortDate(new Date(point.at).toISOString());
const reading = point => [ratio(rate(point)),amount(point),stamp(point)].join(' · ');
const valueText = point => '<strong>' + safe(ratio(rate(point))) + '</strong><span>' + amount(point)
  + '</span><span>' + stamp(point) + '</span>';

function plot(points,mini) {
  if (!points.length) return empty('暂无带时间的任务进度');
  const first = points[0], last = points.at(-1), multi = points.length > 1;
  const coords = multi ? points.map(p => [100*(p.at-first.at)/(last.at-first.at),100-rate(p)]) : [];
  const path = coords.map(([x,y]) => x + ',' + y).join(' ');
  const marks = !mini && coords.length <= 24 ? coords.map(([x,y]) =>
    '<span class="wc-sample" aria-hidden="true" style="left:' + x + '%;top:' + y + '%"></span>').join('') : '';
  const single = !multi ? '<span class="wc-single">仅 1 次观测</span>' : '';
  const slider = !mini && multi ? ' tabindex="0" role="slider" aria-label="按时间查看完成率" aria-valuemin="1"'
    + ' aria-valuemax="' + points.length + '" aria-valuenow="' + points.length + '" aria-valuetext="' + safe(reading(last))
    + '" data-wc-points="' + safe(JSON.stringify(points)) + '"' : '';
  return '<span class="wc-reading">' + valueText(last) + single + '</span>'
    + '<span class="wc-scale"><span class="wc-y" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></span>'
    + '<span class="wc-plot"' + slider + ' style="--x:' + (multi ? 100 : 50) + '%;--y:' + (100-rate(last)) + '%">'
    + (multi ? '<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">'
      + '<polygon points="0,100 ' + path + ' 100,100"></polygon>'
      + '<polyline points="' + path + '" vector-effect="non-scaling-stroke"></polyline></svg>' : '')
    + marks + '<span class="wc-cursor" aria-hidden="true"></span></span>'
    + (multi && !mini ? '<span class="wc-x"><span>' + stamp(first) + '</span><span>' + stamp(last) + '</span></span>' : '')
    + '</span>';
}

function trend(rows,mini,selectedId) {
  if (!rows.length) return empty('暂无任务进度观测');
  const tasks = rows.map(row => ({id:row.id,title:label(row),warning:!valid(row)?'当前进度待核':warning(row),points:observations(row)}));
  const saved = selectedId && tasks.find(row=>row.id===selectedId);
  if(selectedId && !saved)tasks.unshift({id:selectedId,title:'原任务暂无记录',points:[],warning:'观测不可用'});
  const task = saved || (selectedId ? tasks[0] : tasks.find(row => row.points.length) || tasks[0]);
  if (mini) return plot(task.points,true);
  const selector = tasks.length === 1 ? '<span class="wc-name">' + safe(task.title) + '</span>'
    : '<select data-wc-source aria-label="趋势任务">' + tasks.map(row => '<option value="' + safe(row.id)
      + '" data-wc-task="' + safe(JSON.stringify(row)) + '"' + (row===task ? ' selected' : '') + '>'
      + safe(row.title) + '</option>').join('') + '</select>';
  return selector + '<span data-wc-trend="'+safe(task.id)+'">' + series(task) + '</span>';
}

function series(task) {
  return plot(task.points,false) + '<span class="wc-foot"><span>'
    + safe([task.warning,task.warning==='当前进度待核'&&task.points.length?'显示上次有效观测':'',task.points.length > 1 ? '显示 ' + task.points.length + ' 个观测点' : ''].filter(Boolean).join(' · '))
    + '</span>' + (task.points.length > 1 ? '<span>滑动或按 ← → 读数</span>' : '')
    + link(href(task.id),'任务详情') + '</span>';
}

export function renderChart(card,data,{mini=false,selectedId}={}) {
  const {kind,source} = card;
  let body;
  if (kind === 'distribution') body = distribution(data,mini);
  else {
    const rows = selected(kind === 'resources' ? data.devices : data.tasks,source);
    if (!rows.length && source) body = empty('绑定的' + (kind === 'resources' ? '设备' : '任务') + '暂无记录');
    else if (kind === 'comparison') body = comparison(rows,mini);
    else if (kind === 'resources') body = resources(rows,mini);
    else if (kind === 'trend') body = trend(rows,mini,source||selectedId);
    else return '';
  }
  return '<span class="wc-chart' + (mini ? ' wc-mini' : '') + '" data-wc-kind="' + kind + '"'
    + (mini ? ' aria-hidden="true"' : '') + '>' + body + '</span>';
}

function pick(button) {
  const root = button.closest('.wc-chart');
  for (const el of root.querySelectorAll('[data-wc-pick]')) el.setAttribute('aria-pressed',String(el===button));
  const measure = button.closest('[data-wc-detail]');
  if (measure) root.querySelector('[data-wc-foot]').textContent = measure.dataset.wcDetail;
  else {
    const center = root.querySelector('.wc-center');
    center.firstElementChild.textContent = button.querySelector('.wc-share').textContent;
    center.lastElementChild.textContent = button.querySelector('.wc-key').textContent;
    for (const arc of root.querySelectorAll('[data-wc-sector]')) {
      arc.classList.toggle('wc-active',arc.dataset.wcSector===button.dataset.wcPick);
    }
  }
}

const seriesCache=new WeakMap();
function samplesFor(el){
  const raw=el.dataset.wcPoints;
  let data=seriesCache.get(el);
  if(data?.raw!==raw){data={raw,points:JSON.parse(raw)};seriesCache.set(el,data)}
  return data.points;
}

function scrub(el,event) {
  const points = samplesFor(el);
  const lo = points[0].at, span = points.at(-1).at - lo;
  let index = Number(el.getAttribute('aria-valuenow')) - 1;
  if (event.type === 'keydown') {
    const moves = {ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:0,End:points.length-1};
    if (!Object.hasOwn(moves,event.key)) return;
    event.preventDefault();
    index = Math.max(0,Math.min(points.length-1,moves[event.key]));
  } else {
    const box = el.getBoundingClientRect();
    const at = lo + span * (event.clientX - box.left) / box.width;
    let left=0,right=points.length-1;
    while(left<right){
      const mid=(left+right)>>>1;
      if(at<=(points[mid].at+points[mid+1].at)/2)right=mid;
      else left=mid+1;
    }
    index=left;
  }
  if (Number(el.getAttribute('aria-valuenow')) === index+1) return;
  setPoint(el,points,index);
}

function setPoint(el,points,index) {
  const lo=points[0].at,span=points.at(-1).at-lo;
  const point = points[index];
  el.style.setProperty('--x',100*(point.at-lo)/span + '%');
  el.style.setProperty('--y',100-rate(point) + '%');
  el.setAttribute('aria-valuenow',String(index+1));
  el.setAttribute('aria-valuetext',reading(point));
  el.closest('[data-wc-trend]').querySelector('.wc-reading').innerHTML = valueText(point);
}

// A chart is allowed to refresh while the user is inspecting one measurement.
export function rememberChart(body) {
  const control=body.querySelector('[data-wc-source]');
  const plot=body.querySelector('[data-wc-points]');
  if(!plot && !control)return null;
  const points=plot?JSON.parse(plot.dataset.wcPoints):[];
  const index=plot?Number(plot.getAttribute('aria-valuenow'))-1:-1;
  return {id:control?.value||body.querySelector('[data-wc-trend]')?.dataset.wcTrend,at:index>=0 && index!==points.length-1?points[index].at:null};
}
export function restoreChart(body,state) {
  if(!state || state.at==null)return;
  const plot=body.querySelector('[data-wc-points]');
  if(!plot)return;
  const points=JSON.parse(plot.dataset.wcPoints);
  const index=points.findIndex(p=>p.at===state.at);
  if(index>=0)setPoint(plot,points,index);
  else {
    const status=body.querySelector('.wc-foot span');
    if(status)status.textContent='原读数不在当前取样内，已显示最新观测';
  }
}

export function bindCharts(host,signal) {
  const on = (name,fn) => host.addEventListener(name,fn,{signal});
  on('change',({target}) => {
    if (!target.matches('[data-wc-source]')) return;
    const task = JSON.parse(target.selectedOptions[0].dataset.wcTask);
    const reading=target.closest('.wc-chart').querySelector('[data-wc-trend]');
    reading.dataset.wcTrend=task.id;
    reading.innerHTML=series(task);
  });
  function inspect({target}) {
    const button = target.closest('[data-wc-pick]') || target.closest('[data-wc-detail]')?.querySelector('[data-wc-pick]');
    if (button) pick(button);
    else if (target.matches('[data-wc-sector]')) {
      const buttons = target.closest('.wc-chart').querySelectorAll('[data-wc-pick]');
      const key = buttons[Number(target.dataset.wcSector)];
      if (key) pick(key);
    }
  }
  for (const event of ['focusin','pointerover','click']) on(event,inspect);
  let frame;
  signal?.addEventListener('abort',()=>cancelAnimationFrame(frame),{once:true});
  for (const event of ['pointerdown','pointermove','keydown']) on(event,e => {
    const plot = e.target.closest('[data-wc-points]');
    if(!plot)return;
    cancelAnimationFrame(frame);
    if(event==='pointermove'){
      frame=requestAnimationFrame(()=>{if(plot.isConnected)scrub(plot,e)});
    }else scrub(plot,e);
  });
}
