import { bytes, bounded, deviceHref, finite, fmt, href, isCluster, jobLabels, pct, pill,
         quality, safe, shortDate } from './format.js';
import {scrollRegion} from './navigation.js';

export function linkStatus(device) {
  const observation = device.network?.observation || device.connection_observation || device.observation;
  const state = device.network?.connection || device.connection;
  if (state === 'local') return ['fresh', '本地'];
  if (state === 'error') return ['error', '探测失败'];
  if (state === 'reported' && quality(observation) === 'fresh') return ['fresh', '可达'];
  if (quality(observation) === 'stale') return ['stale', '旧观测'];
  return ['unknown', '未观测'];
}

function highestGpu(telemetry) {
  const readings = (telemetry?.gpus || []).map(gpu => gpu.percent).filter(finite);
  return readings.length ? Math.max(...readings) : null;
}

function capacityPercent(sample) {
  const used = sample?.used_bytes, total = sample?.total_bytes;
  return finite(used) && finite(total) && used >= 0 && total > 0 && used <= total ? 100 * used / total : null;
}

const storageKind = volume => ({system:'系统盘', internal:'内置盘', external:'外置盘', local:'本地盘'})[volume?.kind] || '存储盘';
const storageLabel = volume => [...new Set([storageKind(volume), volume.title].filter(Boolean))].join(' · ');

function storageReading(device) {
  const tele = device.telemetry || {};
  const volumes = Array.isArray(tele.storage_volumes)
    ? tele.storage_volumes.filter(v => typeof v?.id === 'string' && v.id) : [];
  const selected = globalThis.workweftStorage?.get(device.id) || '';
  // Never replace an absent pin with a different disk, even in an older snapshot.
  const legacy = tele.disk && {...tele.disk, kind:tele.disk.path === '/' ? 'system' : 'local'};
  const auto = volumes.find(v => v.kind === 'system') || volumes.find(v => v.kind === 'internal') || legacy;
  const volume = selected ? volumes.find(v => v.id === selected) : auto;
  const last = quality(tele.observation) !== 'fresh' || Boolean(tele.error) || linkStatus(device)[0] === 'error';
  const amount = capacityPercent(volume);
  const label = selected && !volume ? '固定盘暂不可用' : amount == null ? '暂无存储读数' : storageLabel(volume);
  const free = finite(volume?.free_bytes) && volume.free_bytes >= 0 && volume.free_bytes <= volume.total_bytes
    ? '可用 ' + bytes(volume.free_bytes) : '';
  const summary = [last && amount != null && '上次采样', label, free].filter(Boolean).join(' · ');
  return {volumes, selected, auto, volume, last, amount, label, free, summary};
}

function storagePanel(device) {
  const {volumes, selected, auto, volume, last, amount, label, free} = storageReading(device);
  const option = (id, name, missing=false) => `<option value="${safe(id)}"${id === selected ? ' selected' : ''}${missing ? ' disabled' : ''}>${safe(name)}</option>`;
  const labels = volumes.map(storageLabel);
  const options = option('', auto ? '自动 · ' + storageKind(auto) : '自动 · 系统盘优先')
    + (selected && !volume ? option(selected, '已保留原选择', true) : '')
    + volumes.map((v,i) => {
      const name = labels[i];
      const duplicate = labels.indexOf(name) !== labels.lastIndexOf(name);
      const suffix = duplicate ? ' (' + (v.path || v.id) + ')' : '';
      return option(v.id, '固定 · ' + name + suffix);
    }).join('');
  const name = amount == null ? label : selected ? '' : volume.title;
  const source = [last && amount != null && '上次采样', name, volume?.path].filter(Boolean).join(' · ');
  return `<section class="instrument-card compact storage-panel">
    <div class="storage-head"><h3>存储</h3><b>${pct(amount)}</b></div>
    <div class="measure"><span class="visually-hidden">已用 </span>${bytes(volume?.used_bytes)}<small> / <span class="visually-hidden">总容量 </span>${bytes(volume?.total_bytes)}</small></div>
    <i class="gauge-track capacity-bar"><b style="width:${bounded(amount)}%"></b></i>
    <div class="storage-info"><span>${safe(source)}</span><span>${safe(free)}</span></div>
    <select data-storage-device="${safe(device.id)}" data-ui-focus="storage" aria-label="${safe(device.title)}的存储盘"
      ${(!selected && !volumes.length) || !globalThis.workweftStorage?.set ? 'disabled' : ''}>${options}</select>
    <small class="storage-feedback" role="status"></small>
  </section>`;
}

// One delegated listener for all renders. Posting only the stable ID also
// lets a different pane update this select through the workspace event.
globalThis.document?.addEventListener('change', async event => {
  const pick = event.target.closest?.('select[data-storage-device]');
  if (!pick || pick.disabled || !globalThis.workweftStorage?.set) return;
  const device = pick.dataset.storageDevice;
  const feedback = pick.nextElementSibling;
  feedback.textContent = '';
  try {
    const result = await globalThis.workweftStorage.set(device, pick.value);
    if (result === false) throw new Error('save failed');
  } catch {
    pick.value = globalThis.workweftStorage.get(device) || '';
    feedback.textContent = '未保存，请重新选择存储盘';
  }
});

function gauge(label, value, tone) {
  return `<span class="mini-gauge ${tone}"><span>${safe(label)}</span>
    <i class="gauge-track"><b style="transform:scaleX(${bounded(value)/100})"></b></i><strong>${pct(value)}</strong></span>`;
}

const studioWork = device => '运行 ' + fmt(device.running_jobs);

// Draw the measured samples only. Gaps are real, especially after sleep.
// A shared zero baseline keeps flat queues flat and CPU/GPU on the same scale.
export function miniTrend(device) {
  const cluster=isCluster(device);
  const series=cluster ? ['running','queued'] : ['cpu_percent','gpu_percent'];
  const samples=(cluster?device.scheduler_history:device.telemetry?.history)||[];
  const rows=samples.map(p=>({t:Date.parse(p.observed_at),p}))
    .filter(({t,p})=>Number.isFinite(t)&&series.some(key=>finite(p[key])))
    .sort((a,b)=>a.t-b.t);
  if(rows.length<2) return '';
  const end=rows.at(-1).t, start=Math.max(end-600000,rows[0].t);
  if(end<=start)return '';
  const shown=rows.filter(row=>row.t>=start);
  if(shown.length<2)return '';
  const upper=cluster?Math.max(1,...shown.flatMap(({p})=>series.map(k=>p[k]).filter(finite))):100;
  const plot=series.map((key,i)=>{
    const runs=[];
    let prev=null;
    for(const {t,p} of shown) {
      if(!finite(p[key])) { prev=null; continue; }
      if(prev==null || t-prev>=150000) runs.push([]);
      const x=2+236*(t-start)/(end-start), y=41-38*bounded(p[key],upper)/upper;
      runs.at(-1).push([+x.toFixed(2),+y.toFixed(2)]);
      prev=t;
    }
    if(!runs.length) return '';
    const last=runs.at(-1).at(-1);
    const line=runs.map(run=>'M'+run.join('L')).join('');
    const points=runs.filter(run=>run.length===1).map(run=>run[0]);
    if(points.at(-1)!==last)points.push(last);
    return '<g class="dc-trace-'+i+'"><path vector-effect="non-scaling-stroke" d="'+line+'"/>'
      +points.map(([x,y])=>'<path class="dc-end" vector-effect="non-scaling-stroke" d="M'+x+','+y+'h.001"/>').join('')+'</g>';
  }).join('');
  const clock=t=>{
    const full=shortDate(new Date(t).toISOString()).split(' ').pop();
    return full.slice(0,5)+'<span class="dc-seconds">'+full.slice(5)+'</span>';
  };
  const labels=cluster?['运行','排队']:['CPU','GPU'];
  const keys=series.map((key,i)=>shown.some(row=>finite(row.p[key]))?labels[i]:null);
  const legend=keys.map((label,i)=>label?'<b class="dc-key-'+i+'">'+label+'</b>':'').join('');
  const hint=keys.filter(Boolean).join(' / ')+' · '+shown.length+' 个采样';
  return '<span class="dc-trend" aria-hidden="true" title="'+hint+'">'
    +'<svg viewBox="0 0 240 44" preserveAspectRatio="none"><path vector-effect="non-scaling-stroke" class="dc-guides" d="M0 3H240M0 22H240M0 41H240"/>'
    +plot+'</svg><span><time>'+clock(shown[0].t)+'</time><span class="dc-key">'+legend+'</span><time>'+clock(end)+'</time></span></span>';
}

// Device pages have a small set of independently ordered panels. Refresh
// their values in place, leaving focused controls, scrollers and canvases alive.
function updateReadings(now,next) {
  if(now.isEqualNode(next))return;
  // Do not retarget a live keyboard link in a re-ordered queue.
  if(now.nodeName==='TR' && (now.dataset.queueJob!==next.dataset?.queueJob ||
     now.dataset.receipt!==next.dataset?.receipt)){
    now.replaceWith(next);
    return;
  }
  if(now.nodeType!==next.nodeType || now.nodeName!==next.nodeName) {
    now.replaceWith(next);
    return;
  }
  if(now.nodeType!==Node.ELEMENT_NODE) {
    now.nodeValue=next.nodeValue;
    return;
  }
  if(now.matches('select[data-storage-device]')){
    // Live selectedIndex is a property, not just an HTML attribute. Never
    // replace the focused select itself on hot-plug or changes from a pane.
    const value=next.value;
    now.disabled=next.disabled;
    now.replaceChildren(...next.childNodes);
    now.value=value;
    return;
  }
  if(now.hasAttribute('data-axis-start') || now.hasAttribute('data-axis-end'))return;
  const keep = key => key.startsWith('data-ww-') || (now.tagName==='DETAILS' && key==='open')
    || (now.tagName==='CANVAS' && (key==='width'||key==='height'));
  for(const key of now.getAttributeNames())if(!keep(key)&&!next.hasAttribute(key))now.removeAttribute(key);
  for(const attr of next.attributes)if(!keep(attr.name)&&now.getAttribute(attr.name)!==attr.value)now.setAttribute(attr.name,attr.value);
  if(now.childNodes.length!==next.childNodes.length) {
    now.replaceChildren(...next.childNodes);
    return;
  }
  const incoming=[...next.childNodes];
  for(let i=0;i<incoming.length;i++)updateReadings(now.childNodes[i],incoming[i]);
}

// Update existing device targets in place. A change in identity or order
// must not silently transfer keyboard focus from one host to another.
export function updateFleet(root,markup) {
  if(!root.firstElementChild || !markup){root.innerHTML=markup;return;}
  const template=document.createElement('template');
  template.innerHTML=markup;
  const next=template.content;
  const oldLinks=[...root.querySelectorAll('a[href]')];
  const newLinks=[...next.querySelectorAll('a[href]')];
  const key=document.activeElement?.closest('a[href]');
  const focused=key&&root.contains(key)?key.getAttribute('href'):null;
  const match=(a,b)=>a?.getAttribute('href')===b?.getAttribute('href');
  if(root.childNodes.length===next.childNodes.length && oldLinks.length===newLinks.length &&
     oldLinks.every((a,i)=>match(a,newLinks[i]) && a.className===newLinks[i].className)){
    for(const [i,child] of [...next.childNodes].entries())updateReadings(root.childNodes[i],child);
    return;
  }
  root.replaceChildren(...next.childNodes);
  if(focused){
    const target=[...root.querySelectorAll('a[href]')].find(a=>a.getAttribute('href')===focused && a.getClientRects().length)
       ||root.querySelector('.fleet-head a');
    target?.focus({preventScroll:true});
  }
}

export function patchDevicePage(root,html,overview) {
  const panel=overview?'.fleet.expanded':'.workspace-board';
  const board=root.querySelector(panel);
  if(!board)return false;
  const tpl=document.createElement('template');
  tpl.innerHTML=html;
  const incoming=tpl.content;
  const blockSelector=':scope > [data-ww-item]';
  const current=[...board.querySelectorAll(blockSelector)];
  const container=overview?incoming.querySelector(panel):incoming;
  if(!container)return false;
  const next=new Map(Array.from(container.children).filter(el=>el.hasAttribute('data-ww-item')).map(el=>[el.dataset.wwItem,el]));
  if(!current.length || next.size!==current.length || current.some(el=>!next.has(el.dataset.wwItem)))return false;
  if(overview){
    const a=root.querySelector('.device-overview-header'),b=incoming.querySelector('.device-overview-header');
    if(!a||!b)return false;
    updateReadings(a,b);
  }else{
    const intro=root.querySelector('.workspace-intro');
    if(!intro)return false;
    const other=document.createElement('div');
    other.className=intro.className;
    while(incoming.firstChild && !incoming.firstChild.dataset?.wwItem)other.append(incoming.firstChild);
    updateReadings(intro,other);
  }
  for(const el of current)updateReadings(el,next.get(el.dataset.wwItem));
  return true;
}


function deviceCard(device, selected, expanded) {
  const [state, status] = linkStatus(device);
  const cluster = isCluster(device);
  const tele = device.telemetry || {};
  const icon = cluster ? 'cluster' : 'host';
  const measured = quality(tele.observation) === 'fresh';
  const studio = device.kind === 'Studio';
  let metrics, note, memory, storage, capacity;
  if (cluster) {
    metrics = `<span class="queue-counts"><span><b>${fmt(device.running_jobs)}</b>运行</span>
      <span><b>${fmt(device.queued)}</b>排队</span></span>`;
    note = state === 'error' ? '上次队列 · ' + shortDate(device.observation?.observed_at) : (device.alias||'查看队列');
  } else {
    const gpuLabel = tele.gpus?.length > 1 ? 'GPU 最高' : 'GPU';
    metrics = gauge('CPU', measured ? tele.cpu_percent : null, 'cpu')
      + gauge(gpuLabel, measured ? highestGpu(tele) : null, 'gpu');
    const ram = measured ? capacityPercent(tele.memory) : null;
    memory = '内存 ' + pct(ram);
    storage = storageReading(device);
    const disk = storage.last ? null : storage.amount;
    capacity = '存储 ' + pct(disk) + ' · ' + storage.summary;
    metrics += gauge('内存', ram, 'ram') + gauge('存储', disk, 'storage');
    if (studio) note = studioWork(device);
    else if (tele.error || !measured) note = tele.error ? '硬件采样失败' : tele.observation?.observed_at ? '硬件采样过期' : '等待硬件采样';
    else note = tele.cpu_model || device.alias;
  }
  const summary = cluster ? '运行 ' + fmt(device.running_jobs) + ' · 排队 ' + fmt(device.queued)
    : 'CPU ' + pct(measured ? tele.cpu_percent : null) + ' · GPU ' + pct(measured ? highestGpu(tele) : null);
  const route=device.network?.route || device.route;
  const chart=expanded ? miniTrend(device) : '';
  const name=`<strong class="dc-name">${safe(device.title)}</strong>`;
  const footer=expanded && cluster && route && state!=='error' ? route : note;
  return `<a class="device-card ${icon}-card${studio?' studio-card':''}" data-id="${safe(device.id)}" href="${deviceHref(device.id)}"
    aria-label="${safe([device.title,status,summary,memory,capacity,studio ? note : null].filter(Boolean).join(' · '))}" ${selected === device.id ? 'aria-current="page"' : ''}>
    <span class="dc-top"><i class="device-icon icon-${icon}" aria-hidden="true"></i>${expanded?name:''}
      <span class="link-status ${state}"><i></i>${status}</span></span>
    ${expanded?'':name}
    <span class="dc-metrics"${storage ? ' title="' + safe(storage.summary) + '"' : ''}>${metrics}</span>${expanded && storage ? `<span class="dc-storage-info" title="${safe(storage.summary)}">${safe(storage.summary)}</span>` : ''}${chart}
    <span class="dc-foot"><span>${safe(footer)}</span><i class="chevron" aria-hidden="true"></i></span>
    ${expanded && route && route!==footer ? `<span class="dc-route">${safe(route)}</span>` : ''}
  </a>`;
}

export function fleetPanel(devices, selected = null, expanded = false) {
  const hosts = devices.filter(d => !isCluster(d)).sort((a,b) => Number(b.kind === 'Studio') - Number(a.kind === 'Studio'));
  const groups = [['调度集群', devices.filter(isCluster)], ['主机资源', hosts]];
  const sections = `${expanded ? '' :
    `<div class="fleet-head"><h2>设备与连接</h2><a class="action-link" href="#devices" aria-label="查看全部设备">全部</a></div>`}
    ${groups.filter(([, items]) => items.length).map(([name, items]) => `<section class="fleet-section" style="--fleet-count:${Math.min(4,items.length)}" data-ww-item="${isCluster(items[0]) ? 'clusters' : 'hosts'}">
      <h3>${name}</h3><div class="device-grid">${items.map(d => deviceCard(d, selected, expanded)).join('')}</div>
    </section>`).join('')}`;
  const cards = expanded ? '<div class="fleet expanded">' + sections + '</div>'
    : '<div class="fleet"><div class="fleet-deck" role="region" aria-label="设备与连接速览" data-scroll-key="fleet-deck">' + sections + '</div></div>';
  if (expanded) return cards;
  const dock = groups.flatMap(([,items]) => items).map(device => {
    const [state,label] = linkStatus(device);
    const tele = device.telemetry || {};
    const fresh = quality(tele.observation) === 'fresh';
    const reading = isCluster(device) ? '运行 ' + fmt(device.running_jobs) + ' · 排队 ' + fmt(device.queued)
      : 'CPU ' + pct(fresh ? tele.cpu_percent : null) + ' · GPU ' + pct(fresh ? highestGpu(tele) : null);
    const disk = isCluster(device) ? null : storageReading(device);
    const capacities = disk ? '内存 ' + pct(fresh ? capacityPercent(tele.memory) : null) + ' · 存储 ' + pct(disk.last ? null : disk.amount) : '';
    const work = device.kind === 'Studio' ? ' · 运行 ' + fmt(device.running_jobs) : '';
    return `<a href="${deviceHref(device.id)}" aria-label="${safe(device.title+'，'+label+'，'+reading+work+(capacities ? '，'+capacities : ''))}"
      ${selected === device.id ? 'aria-current="page"' : ''}><strong><i class="link-status ${state}"><i></i></i>${safe(device.title)}</strong>
      <small>${reading}${work}</small>${capacities ? '<small>' + capacities + '</small>' : ''}</a>`;
  }).join('');
  return cards + '<nav class="compact-fleet" data-scroll-key="fleet-dock" aria-label="设备速览">' + dock + '</nav>';
}

export function devicePauseControl(held) {
  return `<button type="button" class="dc-pause" data-device-pause data-held="${held}" data-ui-focus="pause"
    title="${held?'继续自动刷新':'仅暂停此页自动刷新，后台采集和作业不受影响'}">
    <i aria-hidden="true"></i>${held?'已暂停 · 继续':'暂停刷新'}</button>`;
}

export function deviceOverview(snapshot,tools='') {
  const devices = snapshot.devices;
  const reachable = devices.filter(d => linkStatus(d)[0] === 'fresh').length;
  return `<header class="hero device-overview-header"><h1>设备与连接</h1><div class="dc-clock"><p>可用 ${reachable} / ${devices.length} 台 · 采集 ${shortDate(snapshot.captured_at)}</p>${tools}</div></header>
    ${fleetPanel(devices, null, true)}`;
}

function trend(series, name, points) {
  const keys = series.split(',');
  const count = (points || []).filter(row => keys.some(k => finite(row[k]))).length;
  if (!count) return '<div class="no-trend">暂无趋势采样</div>';
  return `<figure class="trend"><canvas data-series="${safe(series)}" role="img"
    aria-label="${safe(name)}，最近十分钟 ${count} 个实测点"></canvas>
    <figcaption><span data-axis-start></span><span>${count} 个采样</span><span data-axis-end></span></figcaption></figure>`;
}

const seriesColors = {cpu_percent: '#6ee7b7', gpu_percent: '#a5b4fc', running: '#6ee7b7', queued: '#fcd34d'};

export function drawCharts(root, device, capturedAt) {
  if (!device) return;
  const points = (isCluster(device) ? device.scheduler_history : device.telemetry?.history) || [];
  const end = Date.parse(capturedAt);
  if (!Number.isFinite(end)) return;
  const plots=[...root.querySelectorAll('canvas[data-series]')].map(canvas=>[canvas,canvas.getBoundingClientRect()]);
  for (const [canvas,{width,height}] of plots) {
    if (width < 4 || height < 4) continue;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth=Math.round(width*ratio),pixelHeight=Math.round(height*ratio);
    if (canvas._wwPoints===points && canvas._wwEnd===end && canvas.width===pixelWidth && canvas.height===pixelHeight) continue;
    if(canvas.width!==pixelWidth)canvas.width=pixelWidth;
    if(canvas.height!==pixelHeight)canvas.height=pixelHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    canvas._wwPoints=points;
    canvas._wwEnd=end;
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,pixelWidth,pixelHeight);
    ctx.scale(ratio, ratio);
    const keys = canvas.dataset.series.split(',');
    const times = points.filter(p => keys.some(k => finite(p[k]))).map(p => Date.parse(p.observed_at)).filter(Number.isFinite);
    const start = Math.max(end - 600000, Math.min(end - 10000, ...times));
    const caption = canvas.nextElementSibling;
    const axis = time => shortDate(new Date(time).toISOString()).split(' ').pop();
    caption.querySelector('[data-axis-start]').textContent = axis(start);
    caption.querySelector('[data-axis-end]').textContent = axis(end);
    const max = isCluster(device) ? Math.max(1, ...points.flatMap(p => keys.map(k => p[k]).filter(finite))) : 100;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
      const y = 3 + (height - 6) * i / 4;
      ctx.moveTo(0, y); ctx.lineTo(width, y);
    }
    ctx.stroke();
    for (const key of keys) {
      let previous = null;
      const color = seriesColors[key];
      for (const point of points) {
        const t = Date.parse(point.observed_at);
        if (!finite(point[key]) || !Number.isFinite(t) || t < start || t > end) { previous = null; continue; }
        const x = Math.max(2, Math.min(width - 2, (t - start) / (end - start) * width));
        const y = height - 3 - Math.max(0, Math.min(1, point[key] / max)) * (height - 6);
        if (previous && t - previous.t < 150000) {
          ctx.beginPath(); ctx.moveTo(previous.x, previous.y); ctx.lineTo(x, y);
          ctx.strokeStyle = color; ctx.lineWidth = 1.75; ctx.stroke();
          ctx.lineTo(x, height); ctx.lineTo(previous.x, height); ctx.closePath();
          ctx.fillStyle = color + '18'; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
        previous = {x, y, t};
      }
    }
  }
}

function capacityMetric(title, sample, suffix) {
  const used = sample?.used_bytes, total = sample?.total_bytes;
  const value = capacityPercent(sample);
  return `<section class="instrument-card compact"><h3>${safe(title)} ${suffix ? '<small>' + safe(suffix) + '</small>' : ''}</h3>
    <div class="measure">${bytes(used)}<small> / ${bytes(total)}</small></div>
    <i class="gauge-track capacity-bar"><b style="width:${bounded(value)}%"></b></i></section>`;
}

function hardwarePanel(device) {
  const tele = device.telemetry || {};
  const history = tele.history || [];
  const gpus = tele.gpus || [];
  const cores = tele.per_cpu_percent || [];
  const load = (tele.load_avg || []).map(value => fmt(value)).join(' / ');
  const net = tele.network_io;
  const rate = value => finite(value) ? bytes(value) + '/s' : '—';
  const logical = tele.logical_cpus ?? device.logical_cpus;
  const cpuInfo = [tele.cpu_model, logical != null ? fmt(logical) + ' 个逻辑核' : null].filter(Boolean).join(' · ');
  const cpuDetails = cores.length ? `<details class="core-details" data-persist="cores"><summary>每核负载 · ${cores.length}</summary>
    <div class="core-grid">${cores.map((v,i) => `<span title="CPU ${i} · ${pct(v)}" style="--level:${bounded(v)}%">
      <small>${i}</small>${pct(v)}</span>`).join('')}</div></details>` : '';
  const gpuInfo = gpus.length ? gpus.map(g => `<div class="gpu-model"><span>${safe(g.name)}</span>
    ${gpus.length > 1 ? '<b>' + pct(g.percent) + '</b>' : ''}${!finite(g.percent) ? '<small>设备未报告利用率</small>' : ''}
    ${finite(g.memory_used_bytes) ? `<small>${g.memory_kind === 'shared' || (!finite(g.memory_total_bytes) && /apple/i.test(g.name || tele.cpu_model || '')) ? 'GPU 共享内存' : '显存'} ${bytes(g.memory_used_bytes)}${finite(g.memory_total_bytes) ? ' / ' + bytes(g.memory_total_bytes) : ''}</small>` : ''}</div>`).join('')
    : '<p class="muted-on-dark">未取得 GPU 读数</p>';
  const sampleState = tele.error || (quality(tele.observation) === 'fresh' ? '已采样' : tele.observation?.observed_at ? '上次采样' : '尚无硬件采样');
  return `<section data-ww-item="resources" class="resource-board" aria-label="资源监视器"><header class="board-head">
    <h2>资源监视器</h2><span>${safe(sampleState)} · ${shortDate(tele.observation?.observed_at)}</span></header>
    <div class="instrument-grid">
      <section class="instrument-card cpu-panel"><div class="instrument-head"><h3>处理器 <small>CPU</small></h3>
        <strong>${pct(tele.cpu_percent)}</strong></div><p class="hardware-name">${safe(cpuInfo || '未报告型号')}</p>
        ${trend('cpu_percent', 'CPU 利用率', history)}
        ${load ? `<div class="load-line"><span>负载 · 1 / 5 / 15 min</span><b>${safe(load)}</b></div>` : ''}
        ${cpuDetails}</section>
      <section class="instrument-card gpu-panel"><div class="instrument-head"><h3>图形处理器 <small>GPU</small></h3>
        <strong>${pct(highestGpu(tele))}</strong></div>${gpuInfo}
        ${trend('gpu_percent', gpus.length > 1 ? '多卡最高利用率' : 'GPU 利用率', history)}
        ${gpus.length > 1 ? '<small class="muted-on-dark">曲线取各卡利用率最高值</small>' : ''}</section>
    </div><div class="compact-instruments">
      ${capacityMetric('内存', tele.memory, 'RAM')}
      ${storagePanel(device)}
      <section class="instrument-card compact net-panel"><h3>网络 <small>${safe(net?.interface || '')}</small></h3>
        <div><span>接收</span><b>${rate(net?.rx_bytes_s)}</b></div>
        <div><span>发送</span><b>${rate(net?.tx_bytes_s)}</b></div></section>
    </div></section>`;
}

function jobLink(job) {
  const text = safe(job.task || job.reported_name || job.id);
  return job.cell_id && job.task_id ? `<a class="text-link" href="${href(job.task_id,job.cell_id)}">${text}</a>` : text;
}

const studioClock = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai',
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});

function studioTime(value) {
  const stamp = Date.parse(value);
  return Number.isFinite(stamp)
    ? `<time datetime="${safe(value)}" title="${safe(value)}">${studioClock.format(stamp)}</time>` : '—';
}

function studioJobRow(job) {
  const state = ({RUNNING:'运行', PENDING:'排队'})[job.state] || job.state;
  const progress = [job.last_step, job.target_step].some(finite)
    ? `${fmt(job.last_step)} / ${fmt(job.target_step)}` : '—';
  return `<tr data-queue-job="${safe(job.id)}" tabindex="-1">
    <td class="mono">${safe(job.id)}</td><td>${jobLink(job)}</td>
    <td>${safe(job.phase)}</td><td class="mono">${safe(job.pid)}</td>
    <td>${safe(state)}</td><td class="mono">${progress}</td></tr>`;
}

function studioQueue(device) {
  const rows = [...(device.jobs || []), ...device.pending_jobs || []];
  const observed = device.queue_observed_at || (device.observation?.observed_at);
  const header = ['作业标识','任务','阶段','PID','状态','最新步 / 目标步'];
  const observedCount = finite(device.running_jobs) ? '报告运行 ' + fmt(device.running_jobs) + ' 项' : '运行数待核';
  const legacy = `<p class="empty-state">${observedCount}，列出运行 ${fmt(device.jobs?.length)} 项、排队 ${fmt(device.pending_jobs?.length)} 项。</p>`;
  const table = `<div class="table-scroll scroll-region"${scrollRegion('主机作业清单', 'studio-jobs')}><table class="data-table"><thead><tr>
    ${header.map(label => '<th scope="col">' + label + '</th>').join('')}</tr></thead>
    <tbody>${rows.map(studioJobRow).join('')}</tbody></table></div>`;
  return `<section class="detail-panel" data-ww-item="queue"><header class="section-head"><h2>跟踪的作业</h2>
    <span>队列观测 ${studioTime(observed)} · UTC+8</span></header>
    ${legacy}${rows.length ? table : ''}</section>`;
}

// Slurm reason identifiers are retained verbatim. Only interpret exact known
// codes; do not guess a cause for custom site messages or mixed reasons.
const slurmReasons=new Map([
  ['QOSMaxCpuPerUserLimit','本次 CPU 请求会超出该服务等级的用户配额'],
  ['QOSMaxJobsPerUserLimit','该服务等级下，用户同时运行的作业数已达上限'],
  ['Priority','有更高优先级的作业等待调度'],
  ['Resources','暂时没有足够的可用资源'],
  ['ReqNodeNotAvail','指定节点暂不可用'],
]);
function reasonSummary(jobs) {
  const reasons=new Map();
  for (const job of jobs) {
    const code=String(job.location||'').trim().replace(/^\(([^()]*)\)$/,'$1');
    if(slurmReasons.has(code))reasons.set(code,(reasons.get(code)||0)+1);
  }
  return [...reasons].map(([key,count])=>
    `<div class="queue-explanation"><span><b>${count} 项</b> · ${slurmReasons.get(key)}</span><code>${key}</code></div>`).join('');
}
function queuePanel(device,filter) {
  const running=device.jobs||[],queued=device.pending_jobs||[];
  const rows=filter==='running'?running:filter==='queued'?queued:[...running,...queued];
  const selected=filter==='queued'?'排队':'运行';
  const unavailable = ['error','unknown'].includes(device.connection) || quality(device.observation) === 'unknown';
  const cluster = isCluster(device);
  const countsKnown = finite(device.running_jobs) && (!cluster || finite(device.queued));
  const missing = [['运行', device.running_jobs, device.jobs], ['排队', device.queued, device.pending_jobs]]
    .filter(([, count, listed]) => finite(count) && count > (listed?.length || 0))
    .map(([name, count, listed]) => name + '作业共 ' + fmt(count) + ' 项，此快照列出 ' + fmt(listed?.length || 0) + ' 项');
  let empty = cluster ? '本轮账号队列为空' : '本轮心跳未列出活动的作业';
  if (unavailable || !countsKnown) empty = '未取得完整调度记录';
  if (missing.length) empty = missing.join(' · ');
  if (filter!=='all' && !rows.length) {
    const expected=filter==='queued'?device.queued:device.running_jobs;
    empty=expected===0?'当前没有'+selected+'作业':missing.find(msg=>msg.startsWith(selected))||'当前快照未列出'+selected+'明细';
  }
  return `<section class="detail-panel" data-ww-item="queue" id="queue-details" aria-label="账号队列"><header class="section-head"><h2>账号队列</h2>
    <span class="queue-caption" role="status">${filter==='all'?'全部':selected} · ${fmt(rows.length)} 条</span>
    ${filter!=='all'?'<button type="button" class="action-link" data-queue-scope="all">显示全部</button>':''}
    </header>
    ${filter==='queued'?reasonSummary(queued):''}
    ${rows.length ? `<div class="table-scroll scroll-region"${scrollRegion('设备活动作业', 'device-jobs')}><table class="data-table scheduler-jobs"><thead><tr><th scope="col">作业标识</th><th scope="col">任务</th><th scope="col">状态</th><th scope="col">节点 / 原因</th></tr></thead>
      <tbody>${rows.map(j => `<tr data-queue-job="${safe(j.id)}" tabindex="-1"><td class="mono">${safe(j.id)}</td><td>${jobLink(j)}<small class="queue-reason">${j.state==='PENDING'?'原因':'节点'} · ${safe(j.location)}</small></td>
    <td>${safe(({RUNNING:'运行',PENDING:'排队'})[j.state] || j.state)}</td><td>${safe(j.location)}</td></tr>`).join('')}</tbody></table></div>
    ${missing.length ? '<p class="empty-state">' + safe(missing.join(' · ')) + '</p>' : ''}`
    : `<p class="empty-state">${empty}</p>`}</section>`;
}

function receiptPanel(device, snapshot, page) {
  const deduped = new Map();
  for (const task of snapshot.tasks) for (const group of task.groups) for (const item of group.items) {
    for (const job of item.jobs || []) if (job.device === device.id) {
      const key = JSON.stringify([String(job.id), String(job.batch ?? ''), String(job.task ?? '')]);
      if (!deduped.has(key)) deduped.set(key, {job, link: href(task.id, item.id)});
    }
  }
  const entries = [...deduped.values()];
  if (!entries.length) return '';
  entries.sort((a,b) => String(b.job.evidence_at || '').localeCompare(String(a.job.evidence_at || ''))
    || String(b.job.id).localeCompare(String(a.job.id), 'en', {numeric:true}));
  const pages = Math.ceil(entries.length / 10);
  page = Math.max(0, Math.min(pages - 1, page));
  const selected = entries.slice(page * 10, (page + 1) * 10);
  return `<section class="detail-panel" data-ww-item="receipts"><header class="section-head"><h2>矩阵关联作业</h2><span>${fmt(entries.length)} 条回执</span></header>
    <div class="table-scroll scroll-region"${scrollRegion('矩阵关联作业', 'device-receipts')}><table class="data-table"><thead><tr><th scope="col">作业标识</th><th scope="col">任务</th><th scope="col">批次</th><th scope="col">最近证据</th></tr></thead><tbody>
    ${selected.map(({job:j,link}) => `<tr data-receipt="${safe(JSON.stringify([j.id,j.batch,j.task,link]))}"><td class="mono"><a class="text-link" href="${link}">${safe(j.id)}</a></td>
    <td>${safe(j.task)}</td><td class="mono">${safe(j.batch)}</td><td>${safe(jobLabels[j.status] || j.status)}</td></tr>`).join('')}
    </tbody></table></div>${pages > 1 ? `<nav class="pager" aria-label="回执翻页"><button type="button" data-page="${page-1}" ${page ? '' : 'disabled'}>上一页</button>
    <span>${page+1} / ${pages}</span><button type="button" data-page="${page+1}" ${page+1 < pages ? '' : 'disabled'}>下一页</button></nav>` : ''}</section>`;
}

function processPanel(device) {
  const list = device.telemetry?.processes;
  return `<section class="detail-panel" data-ww-item="process"><header class="section-head"><h2>本账号进程</h2><span>CPU 排序 · 每核 100%</span></header>
    ${list?.length ? `<div class="table-scroll scroll-region"${scrollRegion('本账号进程', 'device-processes')}><table class="data-table processes">
      <thead><tr><th scope="col">进程</th><th scope="col">PID</th><th scope="col">CPU</th><th scope="col">驻留内存</th></tr></thead><tbody>
      ${list.map(p => `<tr><td>${safe(p.name)}</td><td class="mono">${safe(p.pid)}</td><td class="mono">${pct(p.cpu_percent)}</td>
      <td class="mono">${bytes(p.rss_bytes)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="empty-state">此快照暂无进程采样</p>'}</section>`;
}

export function deviceDetail(device,snapshot,page,filter='all',tools='') {
  const [state, label] = linkStatus(device);
  const head = `<a class="back" href="#devices"><span aria-hidden="true">‹</span> 设备与连接</a><header class="hero device-hero">
    <div><h1>${safe(device.title)}</h1><p>${safe(device.network?.route || device.route)} · ${safe(device.kind)}</p></div>
    <div class="dc-clock">${pill(state,label)}${tools}</div></header>`;
  if (isCluster(device)) {
    const metric=(key,caption,total)=>`<button type="button" data-queue-scope="${key}" data-ui-focus="scope-${key}"
       aria-controls="queue-details" aria-pressed="${filter===key}" title="${filter===key?'显示全部作业':'只看'+caption}">
       <span>${caption}<i aria-hidden="true"></i></span><strong>${fmt(total)}</strong></button>`;
    const warning = state === 'error'
      ? `<p class="source-warning" role="alert">${safe(device.telemetry?.error || '队列探测失败')} · 上次队列 ${shortDate(device.observation?.observed_at)}</p>` : '';
    return head + warning + `<section data-ww-item="resources" class="resource-board cluster-board"><header class="board-head"><h2>Slurm 调度</h2>
      <span>最后实测 ${shortDate(device.observation?.observed_at)}</span></header>
      <div class="scheduler-metrics">${metric('running','运行作业',device.running_jobs)}
      ${metric('queued','有效排队',device.queued)}
      <div class="queue-trend">${trend('running,queued','运行和排队作业数',device.scheduler_history)}</div></div></section>`
      + queuePanel(device,filter) + receiptPanel(device,snapshot,page);
  }
  return head + hardwarePanel(device)
    + (device.kind === 'Studio' || device.jobs?.length || device.pending_jobs?.length ? studioQueue(device) : '') + processPanel(device);
}
