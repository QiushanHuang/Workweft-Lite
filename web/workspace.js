import {request, scopedKey, validProject} from './scope.js';
import {viewPaused, waitForView, safe, fmt, href, deviceHref, percent, shortDate, pct, quality, isCluster} from './format.js';
import {getUiPrefs, syncUiPrefs} from './navigation.js';
import {linkStatus} from './devices.js';

const endpoint = '/api/v1/workspace';
const channelKeys = ['tasks', 'projects', 'research', 'agents', 'history'];
const cacheKey = scopedKey('workweft.public.layout.v1');
const pendingKey = cacheKey + '.pending';
const legacy = Object.keys(getUiPrefs());
const defaultOptions = catalog => Object.fromEntries(Object.entries(catalog.options)
  .map(([key, [, choices]]) => [key, Object.keys(choices)[0]]));
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const optionKeys = ['accent', 'density', 'textScale', 'corners', 'motion'];

function stored(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); }
  catch { return null; }
}

function cache(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private session. */ }
}

export function moduleOrder(items, saved) {
  const keys = Object.keys(items);
  const selected = Array.isArray(saved) ? saved.filter(key => keys.includes(key)) : [];
  return [...new Set([...selected, ...keys])];
}

export function mergeWorkspace(base, patch) {
  const result = {...base};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = value;
  }
  return result;
}

function pageControls(main) {
  switch (document.body.dataset.view) {
    case 'projects': return main.querySelector('.ww-board') || location.hash === '#projects'
      ? ['home', ['homeColumns']] : ['project', ['matrixLayout', 'matrixScale']];
    case 'research': return main.querySelector('.research-workspace')
      ? ['research', ['questionSide', 'researchOverview']]
      : ['', ['readerSize', 'readerWidth', 'outline']];
    case 'fleet': return ['fleet', ['deviceColumns']];
    case 'device': return ['device', ['rail']];
    case 'library': return ['library', ['librarySide', 'readerSize', 'readerWidth']];
    case 'agents': return ['', ['agentSide']];
    case 'history': return main.querySelector('#task-history-page')
      ? ['history', ['historyColumns']] : ['', ['matrixLayout', 'matrixScale']];
    default: return ['tasks', ['matrixLayout', 'matrixScale', 'rail']];
  }
}

// Select only sibling blocks. Moving a reader iframe would destroy its browsing context.
function blocks(main, group) {
  const definitions = {
    home: ['.ww-board'],
    nav: ['#workspace-navigation'],
    research: ['.research-page', {goals:'.research-goal-review', progress:'.research-overview-drawer', questions:'.research-workspace'}],
    tasks: ['.workspace-intro', {metrics:'.metrics', operations:'.task-operations', rerun:'.continuation-jobs'}],
    fleet: ['.fleet.expanded'],
    device: ['.workspace-board'],
    agents: ['.agents-detail'],
    history: ['#task-history-page', {filters:'.th-filters', count:'.th-result-count', list:'.th-list'}],
    project: ['.project-page', {shortcuts:'.ww-project-links', counts:'.proj-counts'}],
    library: ['.catalog-aside', {filters:'.filters', catalog:'.catalog-scroll', pages:'.pager'}],
  };
  if (!definitions[group]) return new Map();
  const [selector, match] = definitions[group];
  const root = group === 'nav' ? document : main;
  const parent = root.querySelector(selector);
  const items = new Map();
  if (!parent) return items;
  for (const el of parent.children) {
    const key = group === 'nav' ? el.querySelector('a')?.dataset.tab
      : match ? Object.keys(match).find(name => el.matches(match[name])) : el.dataset.wwItem;
    if (key) items.set(key, el);
  }
  return items;
}

function rearrange(items, order, hidden, wide, animate) {
  const previous = [...items.keys()];
  const target = order.filter(key => items.has(key));
  const origins = new Map();
  if (animate) for (const el of items.values()) origins.set(el, el.getBoundingClientRect());
  if (!equal(previous, target)) {
    const slots = [...items.values()].map(el => {
      const marker = document.createComment('module');
      el.before(marker);
      return marker;
    });
    target.forEach((id, index) => slots[index].replaceWith(items.get(id)));
  }
  for (const [id, el] of items) {
    el.toggleAttribute('data-ww-hidden', hidden.includes(id));
    el.toggleAttribute('data-ww-wide', wide.includes(id));
  }
  // An unpaired card fills the line before the next full-width card.
  let halfRow;
  for (const key of target) {
    const el = items.get(key);
    if (!el.classList.contains('ww-card')) continue;
    el.removeAttribute('data-ww-fill');
    if (hidden.includes(key)) continue;
    if (wide.includes(key)) {
      halfRow?.setAttribute('data-ww-fill','');
      halfRow = null;
    } else {
      halfRow = halfRow ? null : el;
    }
  }
  halfRow?.setAttribute('data-ww-fill','');
  if (!animate) return;
  const frames=[...origins].map(([el,from])=>[el,from,el.getBoundingClientRect()]);
  for (const [el,from,to] of frames) {
    if (!from.width || !to.width || (to.x === from.x && to.y === from.y)) continue;
    el.animate([{transform:'translate(' + (from.x - to.x) + 'px,' + (from.y - to.y) + 'px)'}, {transform:'none'}],
      {duration:210, easing:'cubic-bezier(.2,.7,.3,1)'});
  }
}

const paths = {
  up:'M5 11l5-5 5 5', down:'M5 8l5 5 5-5',
  show:'M1.5 10Q10-3 18.5 10Q10 23 1.5 10ZM13 10a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  hide:'M3 3l14 14M7 5Q14 3 18.5 10l-3 4M4 6l-2.5 4Q7 18 14 15',
  wide:'M2 5h16v10H2zM10 5v10', full:'M2 5h16v10H2z',
  grip:'M7 5h.1M7 10h.1M7 15h.1M13 5h.1M13 10h.1M13 15h.1',
  projects:'M2 5h6l2 2h8v10H2zM2 9h16', research:'M10 5Q6 2 2 4v12q4-2 8 1 4-3 8-1V4q-4-2-8 1v12',
  tasks:'M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h5v5h-5z',
  devices:'M2 3h16v11H2zM7 17h6M10 14v3', arrow:'M4 10h12m-5-5 5 5-5 5',
  library:'M3 4v12M7 4v12M11 4l5 12', history:'M2 9a8 8 0 1 1 2 6M2 4v5h5m3-4v5l3 2',
  agents:'M7 3h6v5H7zM2 13h5v4H2zM13 13h5v4h-5zM10 8v3M4 13v-2h12v2',
};
const icon = key => '<svg class="ww-icon" aria-hidden="true" viewBox="0 0 20 20"><path d="' + paths[key] + '"/></svg>';

export function initWorkspace(main, onChange) {
  const root = document.documentElement;
  const panel = document.querySelector('#view-options');
  const editor = document.querySelector('#ww-editor');
  const status = document.querySelector('#ww-sync');
  const opener = document.querySelector('#options-open');
  const undo = panel.querySelector('[data-ww-undo]');
  const stack = [];
  let catalog, defaults, server = null, changes, activeTab = 'view', applied = {}, retry, saving = false;
  let pending = stored(pendingKey) || {};
  let current = stored(cacheKey) || getUiPrefs();
  let editorMarkup = '';
  const volumeKey = id => 'volume:' + id;
  const volumes = () => Object.entries(current).filter(([key])=>key.startsWith('volume:')).sort();
  let lastVolumes=volumes();
  window.workweftStorage=Object.freeze({
    get(id) {
      const value=current[volumeKey(id)];
      return validProject(id) && validProject(value) ? value : '';
    },
    set(id,value) {
      if(!validProject(id) || (value!=='' && !validProject(value)))return;
      if(window.workweftStorage.get(id)!==value)update({[volumeKey(id)]:value||null},false);
    }
  });
  let group = '', fields = [], dragKey = '', lastNav;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let stopped = false;
  let notesVersion = '0';
  const values = key => Array.isArray(current[key]) ? current[key] : [];
  // On a narrow default dashboard put time-sensitive information above
  // historical coverage. A manually ordered or custom dashboard always wins.
  const compactHome=matchMedia('(max-width:760px)');
  const order = name => {
    const saved=current['order.' + name];
    const narrow=name==='home' && compactHome.matches && !Array.isArray(saved);
    return moduleOrder(catalog.groups[name].items,narrow?['tasks','devices']:saved);
  };
  compactHome.addEventListener('change',()=>{
    if(!catalog || !main.querySelector('.ww-home') || Array.isArray(current['order.home']))return;
    const active=document.activeElement;
    updateBlocks('home',false);
    if(active && main.contains(active) && document.activeElement!==active)active.focus({preventScroll:true});
    if(panel.matches(':popover-open'))drawEditor();
  });
  const choice = key => Object.hasOwn(catalog.options[key][1], current[key]) ? current[key] : defaults[key];
  const activeKeys = () => [...fields, ...(group ? ['order.' + group,'hidden.' + group] : []),
    ...(group === 'home' ? ['wide.home'] : [])];
  const base = () => server ? server.preferences : current;
  function syncStatus(label, state = '') {
    if (status.dataset.state !== state) status.dataset.state = state;
    if (status.textContent !== label) status.textContent = label;
    opener.toggleAttribute('data-unsynced', state === 'error');
  }

  function updateBlocks(name, animate) {
    if (!name) return;
    const nodes = blocks(main, name);
    const required = catalog.groups[name].required || [];
    const hidden = values('hidden.' + name).filter(id => !required.includes(id));
    if (name === 'research' && location.hash.startsWith('#research/round/')) {
      nodes.delete('progress');
      main.querySelector('.research-overview-drawer')?.removeAttribute('data-ww-hidden');
    }
    if (nodes.size && [...nodes.keys()].every(id => hidden.includes(id))) hidden.length = 0;
    rearrange(nodes, order(name), hidden, values('wide.' + name), animate);
  }

  function layout(animate = false) {
    if (!catalog) return;
    const next = Object.fromEntries(Object.keys(defaults).map(key => [key,choice(key)]));
    const changed = !equal(next, applied);
    if (changed) {
      for (const [key, value] of Object.entries(next)) root.dataset[key] = value;
      syncUiPrefs(Object.fromEntries(legacy.map(key => [key, next[key]])));
      applied = next;
      window.wwPane?.appearance?.(next);
      window.dispatchEvent(new CustomEvent('ww-layout', {detail:next}));
    }
    const nav = [order('nav'),values('hidden.nav')];
    if (changed || !equal(nav,lastNav)) {
      updateBlocks('nav', false);
      lastNav = nav;
      window.dispatchEvent(new Event('ww-nav-changed'));
    }
    updateBlocks(pageControls(main)[0], animate && !motion.matches && next.motion !== 'off');
  }

  function controls(key) {
    const [label, choices] = catalog.options[key];
    const buttons = Object.entries(choices).map(([value,title]) =>
      '<button type="button" data-choice="' + key + '" data-value="' + value + '" aria-pressed="'
      + (value === choice(key)) + '">' + (key === 'accent' ? '<i class="ww-color ' + value + '"></i>' : '')
      + safe(title) + '</button>').join('');
    return '<div class="ww-option"><span>' + label + '</span><div class="ww-switch" role="group" aria-label="'
      + label + '">' + buttons + '</div></div>';
  }

  function moduleControls() {
    if (!group) return '';
    const desc = catalog.groups[group];
    const present = blocks(main, group);
    const shown = order(group).filter(key => present.has(key));
    if (!shown.length) return '';
    const hidden = values('hidden.' + group);
    const visible = shown.filter(key => !hidden.includes(key));
    const rows = shown.map((key, i) => {
      const name = desc.items[key];
      const isHidden = hidden.includes(key);
      const wide = values('wide.' + group).includes(key);
      function button(action, glyph, title, disabled = false) {
        const label = title + name;
        return '<button type="button" title="' + label + '" aria-label="' + label + '" data-action="' + action
          + '"' + (disabled ? ' disabled' : '') + '>' + icon(glyph) + '</button>';
      }
      return '<li data-module="' + key + '" draggable="true"' + (isHidden ? ' class="is-hidden"' : '') + '>'
        + icon('grip') + '<span>' + name + '</span>'
        + (desc.resizable ? button('width',wide ? 'full':'wide',wide ? '恢复自动宽度 · ':'占满整行 · ') : '')
        + button('up','up','上移',i === 0) + button('down','down','下移',i === shown.length - 1)
        + button('visibility',isHidden ? 'hide':'show',isHidden ? '显示':'隐藏',
          (desc.required || []).includes(key) || (!isHidden && visible.length <= 1)) + '</li>';
    });
    return '<h3>' + desc.title + '</h3><ol class="ww-modules">' + rows.join('') + '</ol>';
  }

  function drawEditor() {
    if (!catalog) return;
    [group,fields] = activeTab === 'view' ? pageControls(main) : activeTab === 'nav' ? ['nav',[]] : ['',optionKeys];
    for (const tab of panel.querySelectorAll('[data-ww-tab]')) tab.setAttribute('aria-pressed', String(activeTab === tab.dataset.wwTab));
    const markup = fields.map(controls).join('') + moduleControls();
    if (editorMarkup !== markup) { editor.innerHTML = markup; editorMarkup = markup; }
    panel.dataset.editorTab = activeTab;
    undo.disabled = stack.length === 0;
  }

  function paint(animate) {
    current = mergeWorkspace(base(),pending);
    cache(cacheKey,current);
    const selectedVolumes=volumes();
    if(!equal(lastVolumes,selectedVolumes)){
      lastVolumes=selectedVolumes;
      window.dispatchEvent(new Event('ww-storage-change'));
    }
    layout(animate);
    drawEditor();
  }

  function update(patch, record = true) {
    if (record) {
      stack.push(Object.fromEntries(Object.keys(patch).map(key => [key,current[key] ?? null])));
      if (stack.length > 30) stack.shift();
    }
    Object.assign(pending,patch);
    cache(pendingKey,pending);
    paint(true);
    syncStatus('同步中');
    void save();
  }

  function accept(reply, requestedRevision) {
    // A slow read must not roll back a newer save. A restored server may legitimately have a lower revision.
    if (!server || reply.revision >= server.revision || requestedRevision === server.revision) {
      server = {revision:reply.revision, preferences:reply.preferences};
    }
    // Task/notes notifications do not require rebuilding the layout editor.
    if (!equal(current,mergeWorkspace(base(),pending))) paint(false);
    if (reply.notes && reply.notes !== notesVersion) {
      notesVersion = reply.notes;
      window.dispatchEvent(new Event('ww-notes-change'));
    }
    if (reply.changes) {
      const changed = changes && channelKeys.filter(key => changes[key] !== reply.changes[key]);
      changes = reply.changes;
      if (changed?.length) onChange(changed);
    }
    if (!Object.keys(pending).length) syncStatus('已同步','ok');
  }

  async function save() {
    if (!server || saving || !Object.keys(pending).length) return;
    clearTimeout(retry);
    saving = true;
    const submitted = {...pending};
    try {
      const payload = {revision:server.revision,preferences:mergeWorkspace(server.preferences,submitted)};
      const response = await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(8000),keepalive:true});
      if (!response.ok && response.status !== 409) throw new Error('保存失败');
      const reply = await response.json();
      if (response.ok) {
        for (const [key,value] of Object.entries(submitted)) if (equal(value,pending[key])) delete pending[key];
        cache(pendingKey,pending);
      }
      accept(reply, payload.revision);
      saving = false;
      if (Object.keys(pending).length) void save();
    } catch {
      saving = false;
      syncStatus('等待重试','error');
      retry = setTimeout(save, 4000);
    }
  }

  async function subscribe() {
    let backoff = 1000;
    while (!stopped) {
      try {
        if (!catalog) {
          const response = await request('/workspace-catalog.json', {signal:AbortSignal.timeout(6000)});
          if (!response.ok) throw new Error('布局设置未就绪');
          catalog = await response.json();
          defaults = defaultOptions(catalog);
          layout();
          drawEditor();
        }
        if (changes && viewPaused()) {
          await waitForView();
          continue;
        }
        const requestedRevision = server?.revision;
        const query = changes ? '?since=' + server.revision + '&wait=15&changes=' + channelKeys.map(key => changes[key]).join(',') + '&notes=' + notesVersion : '?since=0&notes=0';
        const shared = window.wwPane && await window.wwPane.watch(query);
        const response = shared
          ? new Response(shared.status === 204 ? null : shared.text,{status:shared.status})
          : await request(endpoint + query,{cache:'no-store',signal:AbortSignal.timeout(23000)});
        if (stopped || (changes && viewPaused())) continue;
        if (response.status === 204) {
          if (!Object.keys(pending).length) syncStatus('已同步','ok');
          continue;
        }
        if (!response.ok) throw new Error('布局服务未就绪');
        const reply = await response.json();
        if (!server && !reply.revision) {
          const old = getUiPrefs();
          for (const key of legacy) if (old[key] !== defaults[key] && !(key in pending)) pending[key] = old[key];
        }
        accept(reply, requestedRevision);
        void save();
        backoff = 1000;
      } catch {
        syncStatus('等待重连','error');
        await new Promise(resolve => setTimeout(resolve,backoff));
        backoff = Math.min(15000,backoff * 2);
      }
    }
  }

  function move(key, target) {
    const all = order(group);
    const from = all.indexOf(key), to = all.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    all.splice(from,1);
    all.splice(to,0,key);
    update({['order.' + group]:all});
  }
  // Per-task direct grips share the revisioned workspace protocol with the layout panel.
  function toggle(key, name) {
    const set = new Set(values(name));
    if (set.has(key)) set.delete(key);
    else set.add(key);
    update({[name]:[...set]});
  }
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') { activeTab = 'view'; drawEditor(); }
  });
  panel.addEventListener('click', event => {
    const control = event.target.closest('button');
    if (!control) return;
    const d = control.dataset;
    if ('wwClose' in d) {
      if (panel.hidePopover) panel.hidePopover();
      else panel.hidden = true;
      opener.focus();
      return;
    }
    if (!catalog) return;
    if (d.wwTab) { activeTab = d.wwTab; drawEditor(); return; }
    if ('wwUndo' in d && stack.length) { update(stack.pop(),false); return; }
    if ('wwReset' in d) { update(Object.fromEntries(activeKeys().map(key => [key,null]))); return; }
    if (d.choice) {
      update({[d.choice]:d.value});
      editor.querySelector('[data-choice="' + d.choice + '"][data-value="' + d.value + '"]')?.focus({preventScroll:true});
      return;
    }
    const row = control.closest('[data-module]');
    if (!row) return;
    const key = row.dataset.module;
    if (d.action === 'visibility') toggle(key,'hidden.' + group);
    if (d.action === 'width') toggle(key,'wide.' + group);
    if (d.action === 'up') move(key,row.previousElementSibling?.dataset.module);
    if (d.action === 'down') move(key,row.nextElementSibling?.dataset.module);
    const updated = editor.querySelector('[data-module="' + key + '"]');
    const next = updated?.querySelector('[data-action="' + d.action + '"]:not(:disabled)') || updated?.querySelector('button:not(:disabled)');
    next?.focus({preventScroll:true});
  });
  editor.addEventListener('dragstart', e => {
    dragKey = e.target.closest('[data-module]')?.dataset.module || '';
    if (dragKey) { e.dataTransfer.setData('text/plain',dragKey); e.dataTransfer.effectAllowed = 'move'; }
  });
  editor.addEventListener('dragover', e => {
    const row = e.target.closest('[data-module]');
    if (!dragKey || !row) return;
    e.preventDefault();
    row.classList.add('drop');
  });
  editor.addEventListener('dragleave', e => e.target.closest('[data-module]')?.classList.remove('drop'));
  editor.addEventListener('drop', e => {
    const row = e.target.closest('[data-module]');
    if (!dragKey || !row) return;
    e.preventDefault();
    row.classList.remove('drop');
    move(dragKey,row.dataset.module);
    dragKey = '';
  });
  editor.addEventListener('dragend', () => {
    dragKey = '';
    editor.querySelectorAll('.drop').forEach(row => row.classList.remove('drop'));
  });
  window.addEventListener('ww-edit-pref', e => update(e.detail));
  for (const link of document.querySelectorAll('#workspace-navigation [data-tab]')) {
    link.insertAdjacentHTML('afterbegin',icon(link.dataset.tab));
  }
  // Layout follows the application's render boundaries, not every chart or keypress.
  const observer = new MutationObserver(() => {
    layout();
    if (panel.hasAttribute('popover') && panel.matches(':popover-open')) drawEditor();
  });
  observer.observe(main,{childList:true});
  window.addEventListener('ww-library-ready', () => { layout(); drawEditor(); });
  window.addEventListener('pagehide', e => { if (!e.persisted) stopped = true; });
  void subscribe();
}


const boardCards = [
  ['projects','项目覆盖',''],
  ['research','研究与证据','#research'],
  ['tasks','任务进度','#/'],
  ['devices','设备与连接','#devices'],
];

export function boardShell() {
  return '<section class="project-page ww-home"><header class="hero proj-hero"><h1>项目看板</h1>'
    + '<div class="ww-home-actions"><button type="button" data-open-pair="monitor" title="并排查看任务和设备"><i class="scheme right" aria-hidden="true"></i>任务与设备</button>'
    + '<button type="button" data-proj-action="refresh">刷新数据</button></div></header><p class="proj-feedback" role="status"></p>'
    + '<div data-projects-panel></div><div data-wb-host></div><div class="ww-board">' + boardCards.map(([key,label,url]) =>
      '<section class="ww-card" data-ww-item="' + key + '"><header><h2>' + icon(key) + label + '</h2>'
      + (key === 'devices' ? '<time></time>' : '')
      + (url ? '<a href="' + url + '" aria-label="打开' + label + '">查看' + icon('arrow') + '</a>' : '')
      + '</header><div data-home-' + key + '><p class="ww-await" role="status">读取中…</p></div></section>').join('')
    + '</div></section>';
}

function drawCard(root, key, html) {
  const body = root.querySelector('[data-home-' + key + ']');
  if (!body || !root.isConnected) return;
  const focus = body.contains(document.activeElement) && document.activeElement.getAttribute('href');
  if (body.innerHTML === html) return;
  body.innerHTML = html;
  if (focus) [...body.querySelectorAll('a')].find(a => a.getAttribute('href') === focus)?.focus({preventScroll:true});
}

export function fillBoard(main, catalog) {
  const rows = (catalog.projects || []).map(project => {
    const path = '#projects/' + encodeURIComponent(project.id);
    const {present,missing,running} = project.counts || {};
    const total = present + missing + running;
    const coverage = total > 0 ? percent(present,total) : null;
    const metrics=' data-coverage="'+safe(JSON.stringify({present,missing,running,observed_at:project.source_observed_at}))+'"';
    return '<article class="ww-project"'+metrics+'><div class="ww-project-info"><div><h3><a href="' + path + '">' + safe(project.title || project.id)
      + '</a></h3><p>' + safe(project.category || project.description || '') + '</p>'
      + '<time class="ww-index-clock">' + (catalog.local?'规划更新 ':'覆盖快照 ') + shortDate(project.source_observed_at) + '</time></div>'
      + '<div class="ww-donut" style="--value:' + (coverage || 0) + '%" aria-label="数据覆盖率"><b>'
      + (coverage == null ? '—' : pct(coverage)) + '</b></div></div>'
      + '<dl class="ww-totals">' + (catalog.local ? [['目标总数',total],['待处理',missing],['已完成',present]]
        : [['有数据',present],['缺失',missing],['运行中',running]])
        .map(([label,value]) => '<div><dt>' + label + '</dt><dd>' + fmt(value) + '</dd></div>').join('') + '</dl>'
      + '<footer>'
      + '<a class="action-link" href="' + path + '/data">数据清单</a><a class="action-link primary-action" href="'
      + path + '">项目详情</a></footer>'
      + (project.warnings || []).map(w => '<p class="source-warning">' + safe(w) + '</p>').join('') + '</article>';
  });
  drawCard(main,'projects',rows.join('') || '<p>尚未登记项目</p>');
}

function taskRows(payload) {
  return (payload.collection_error ? '<p class="source-warning">采集异常，显示上次记录</p>' : '')
    + (payload.tasks.map(task => {
      const hasTarget = task.target > 0 && Number.isFinite(task.done);
      return '<a class="ww-job" href="' + href(task.id) + '" title="' + safe(task.title) + '"><span>'
        + (task.local_plan?'本地规划 · ':'') + safe(task.nav_title || task.title) + '</span><span class="ww-job-amount">' + fmt(task.done) + ' / ' + fmt(task.target)
        + '</span><span class="ww-meter" '+(hasTarget?'role="meter" aria-label="完成进度" aria-valuemin="0" aria-valuemax="'+task.target+'" aria-valuenow="'+task.done+'"':'aria-label="进度待核"')+'><i style="width:' + (hasTarget ? percent(task.done,task.target) : 0)
        + '%"></i></span><time title="' + (task.local_plan?'最近记录时间':'上游观测时间') + '">' + shortDate(task.observed_at) + '</time></a>';
    }).join('') || '<p>暂无当前任务</p>');
}

function deviceRows(payload) {
  return payload.devices.map(device => {
    const [state,label] = linkStatus(device);
    const cpu = quality(device.telemetry?.observation) === 'fresh' ? device.telemetry.cpu_percent : null;
    const load = !isCluster(device)&&Number.isFinite(cpu)?'<span class="ww-cpu" aria-hidden="true"><i style="width:'+Math.min(100,Math.max(0,cpu))+'%"></i></span>':'';
    const metric = isCluster(device) ? '账号队列 · 运行 ' + fmt(device.running_jobs) + ' · 排队 ' + fmt(device.queued)
      : (device.kind === 'Studio' ? '运行 ' + fmt(device.running_jobs) + ' · ' : '') + 'CPU ' + pct(cpu);
    return '<a class="ww-device" href="' + deviceHref(device.id) + '"><b>' + safe(device.title)
      + '</b><span class="ww-state ' + safe(state) + '">' + safe(label) + '</span><span class="ww-readout">' + load + metric + '</span></a>';
  }).join('') || '<p>本项目未附设备读数</p>';
}

function researchCard(report) {
  const questions = report.questions || [];
  const states = [['done','已核验'],['partial','有待检验'],['open','待验证']];
  const counts = states.map(([id, label]) => [id,label,questions.filter(q => q.status === id).length]);
  const path = report.report?.available ? '#research' : '#research/questions';
  return '<article class="ww-research"><h3><a href="' + path + '">' + safe(report.report?.label || '研究问题')
    + '</a></h3><p>' + fmt(questions.length) + ' 个问题 · ' + fmt(report.edges?.length) + ' 条关系</p>'
    + '<div class="ww-segments" aria-hidden="true">' + counts.map(([id,,n]) => '<span class="' + id
      + '" style="flex-grow:' + n + '"></span>').join('') + '</div>'
    + '<div class="ww-legend">' + counts.map(([id,label,n]) => '<span><i class="' + id + '"></i>'
      + label + ' <b>' + fmt(n) + '</b></span>').join('') + '</div>'
    + '<footer><a class="action-link" href="#research/questions">问题与关联</a><a class="action-link" href="#library/evidence">研究证据</a>'
    + (report.report?.available ? '<a class="action-link primary-action" href="#research">阅读报告</a>' : '') + '</footer></article>';
}

let boardEpoch = 0;
export function refreshBoard(main, telemetryOnly = false) {
  const root = main.querySelector('.ww-board');
  if (!root) return;
  const epoch = ++boardEpoch;
  async function load(path, cards) {
    try {
      const response = await request('/api/v1/' + path,{signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw new Error();
      const payload = await response.json();
      if (epoch !== boardEpoch) return;
      const stamp = root.querySelector('[data-ww-item="devices"] time');
      if (stamp && payload.captured_at) stamp.textContent = payload.devices?.length?'采集 ' + shortDate(payload.captured_at):'';
      for (const [key, render] of Object.entries(cards)) drawCard(root,key,render(payload));
      if (path==='workweft/board') root.dispatchEvent(new CustomEvent('wb-telemetry',{detail:payload}));
    } catch {
      if (epoch !== boardEpoch) return;
      if (path==='workweft/board') root.dispatchEvent(new CustomEvent('wb-telemetry'));
      for (const key of Object.keys(cards)) drawCard(root,key,'<p role="status">数据暂不可用，可点击刷新重试。</p>');
    }
  }
  if (!telemetryOnly) void load('research',{research:researchCard});
  void load('workweft/board',{tasks:taskRows,devices:deviceRows});
}
