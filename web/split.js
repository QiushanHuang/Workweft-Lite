import {request as scopedRequest, scopedKey, projectId, projectURL, validProject, collection} from './scope.js';
import {clamp,deserialize,label,layout,leaves,limit,measure,nextLeaf,pair,parentOf,preset,replace,serialize,validRoute} from './split-model.js';

function appearance(options) {
  for (const key of ['accent','motion','corners','textScale']) {
    const value=options?.[key];
    if(typeof value==='string' && /^[a-z]{1,16}$/.test(value))document.documentElement.dataset[key]=value;
  }
}
try{appearance(JSON.parse(localStorage.getItem(scopedKey('workweft.public.layout.v1'))))}catch{}
const canvas = document.querySelector('#canvas');
const desk = document.querySelector('#desk');
const status = document.querySelector('#desk-status');
const jump = document.querySelector('.desk-jump select');
const initial = deserialize(location.hash);
const mode = new URLSearchParams(location.search).get('mode');
let tree = initial?.tree || preset(mode,location.hash);
let active = initial?.active || leaves(tree)[0], zoom = !!initial?.zoom;
const views = new Map(), polls = new Map();
let drag, raf, saveTimer;

function save() {
  clearTimeout(saveTimer);
  const path = '/split/?project='+projectId+serialize(tree,active,zoom);
  if (path !== location.pathname+location.search+location.hash)
    history.replaceState(null,'',path);
}
function changed() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save,100);
}

function titleFor(node){
  return views.get(node)?.caption || label(node.route);
}
function decorate() {
  const count = leaves(tree).length;
  const title = titleFor(active);
  const pageTitle=title+' · '+count+' 分屏 · Workweft 织程 Lite';
  if (document.title!==pageTitle) document.title=pageTitle;
  document.querySelector('#desk-label').textContent = count+' 分屏';
  jump.replaceChildren(...leaves(tree).map((p,i) => new Option((i+1)+' · '+titleFor(p),p.id,false,p===active)));
  for (const button of document.querySelectorAll('[data-action=right],[data-action=down]')) {
    button.disabled = count >= limit;
    button.title = count >= limit ? '最多四格，请先关闭一格' :
      (button.dataset.action==='right'?'在选中区域右侧增加一格':'在选中区域下方增加一格');
  }
  document.querySelector('#desk-exit').title = '保留「'+title+'」，退出分屏';
  for (const [node,v] of views) if (!node.axis) {
    v.el.classList.toggle('selected',node===active);
    v.frame.title = '分屏 '+node.id+' · '+titleFor(node);
    v.notify?.(node===active,zoom);
  }
}

function focusPane(node) {
  if (active===node || !views.has(node) || zoom) return;
  active = node;
  decorate();
  changed();
}

function place(node,rect,range) {
  const view = views.get(node);
  if(view.el.hidden)view.el.hidden=false;
  view.start?.();
  const {x,y,w,h} = rect,old=view.rect;
  // Only touch geometry for affected panels. The other split branch stays still.
  if(!old || x!==old.x)view.el.style.left=x+'px';
  if(!old || y!==old.y)view.el.style.top=y+'px';
  if(!old || w!==old.w)view.el.style.width=w+'px';
  if(!old || h!==old.h)view.el.style.height=h+'px';
  view.rect=rect;
  if (!range) return;
  view.range = range;
  const pct = v => Math.round(v*100/range.span);
  const aria=[pct(range.low),pct(range.high),pct(range.size)].join('/');
  if(view.aria===aria)return;
  view.aria=aria;
  view.el.setAttribute('aria-valuemin',pct(range.low));
  view.el.setAttribute('aria-valuemax',pct(range.high));
  view.el.setAttribute('aria-valuenow',pct(range.size));
  view.el.setAttribute('aria-valuetext',pct(range.size)+'% / '+(100-pct(range.size))+'%');
  view.el.dataset.ratio = pct(range.size)+'%';
}

function draw() {
  cancelAnimationFrame(raf);
  raf=0;
  const min = measure(zoom ? active : tree);
  const w = Math.max(min.w,drag?.width ?? desk.clientWidth), h = Math.max(min.h,drag?.height ?? desk.clientHeight);
  if(canvas.style.width!==w+'px')canvas.style.width=w+'px';
  if(canvas.style.height!==h+'px')canvas.style.height=h+'px';
  if (zoom) for (const [node,v] of views) v.el.hidden = node!==active;
  layout(zoom ? active : tree,min,{x:0,y:0,w,h},place);
}

// Resizing a large embedded document forces layout in a second browsing
// context. A divider can track the pointer independently. Apply the true
// dimensions on a short pause or on release, without scaling the text.
function previewBoundary(){
  raf=0;
  if(!drag?.guide)return;
  const {node,el}=drag;
  const {size,span}=views.get(node).range;
  const dx=Math.round(node.ratio*span)-size;
  el.style.transform=(node.axis==='x'?'translateX(':'translateY(')+dx+'px)';
  const percent=Math.round(100*node.ratio);
  const text=percent+'% / '+(100-percent)+'%';
  if(el.dataset.ratio!==text){
    el.dataset.ratio=text;
    el.setAttribute('aria-valuenow',percent);
    el.setAttribute('aria-valuetext',text);
  }
}
function settleBoundary(){
  if(!drag?.guide)return;
  drag.el.style.removeProperty('transform');
  views.get(drag.node).aria=null;
  draw();
}
function resize(node,range,size) {
  node.ratio = clamp(size,range.low,range.high)/range.span;
  if(!raf)raf=requestAnimationFrame(drag.guide?previewBoundary:draw);
  if(drag.guide){
    clearTimeout(drag.settle);
    drag.settle=setTimeout(settleBoundary,125);
  }
}
function endDrag(cancel=false) {
  if (!drag) return;
  if (cancel) drag.node.ratio = drag.before;
  clearTimeout(drag.settle);
  drag.el.style.removeProperty('transform');
  drag.el.classList.remove('moving','guided');
  views.get(drag.node).aria=null;
  delete canvas.dataset.drag;
  drag = null;
  draw();
  for(const {frame} of views.values()){
    if(frame?.contentDocument?.documentElement?.hasAttribute('data-pane'))
      frame.contentDocument.dispatchEvent(new Event('ww-resize-ended'));
  }
  save();
}
function makeDivider(node) {
  const el = document.createElement('div');
  const view = {el};
  el.className = 'divider';
  el.tabIndex = 0;
  el.setAttribute('role','separator');
  el.title = '拖动调整比例，双击均分，方向键微调。复杂页面在停顿或松手时重排';
  el.addEventListener('pointerdown',e => {
    if (drag || e.button!==0 || !e.isPrimary) return;
    e.preventDefault();
    el.focus({preventScroll:true});
    el.setPointerCapture(e.pointerId);
    const coord = node.axis==='x' ? 'clientX':'clientY';
    const guide=leaves(node).some(p=>views.get(p).frame.contentDocument?.querySelector(
      '[data-force-content],[data-fixed-study],.research-formal-body,.research-topic,.reader iframe,.proj-matrices,.topo-viewport'));
    drag = {el,node,guide,pointer:e.pointerId,range:view.range,coord,start:e[coord],before:node.ratio,
      width:desk.clientWidth,height:desk.clientHeight};
    el.classList.toggle('guided',guide);
    canvas.dataset.drag = node.axis;
    el.classList.add('moving');
  });
  function move(e) {
    if (drag?.el!==el || drag.pointer!==e.pointerId) return;
    const delta = e[drag.coord]-drag.start;
    if (delta || drag.moved) {
      drag.moved = true;
      resize(node,drag.range,drag.range.size+delta);
    }
  }
  el.addEventListener('pointermove',move);
  el.addEventListener('pointerup',e => {
    if (drag?.el===el && drag.pointer===e.pointerId) { move(e); endDrag(); }
  });
  for (const name of ['pointercancel','lostpointercapture'])
    el.addEventListener(name,e => { if (drag?.el===el && drag.pointer===e.pointerId) endDrag(name==='pointercancel'); });
  el.addEventListener('dblclick',() => { node.ratio=.5; draw(); save(); });
  el.addEventListener('keydown',e => {
    const [less,more] = node.axis==='x' ? ['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
    const {size,span,high,low} = view.range;
    const step = Math.max(1,Math.round(span*(e.shiftKey ? .1 : .01)));
    const target = {[less]:size-step,[more]:size+step,Home:low,End:high,Enter:span/2}[e.key];
    if (target == null) return;
    e.preventDefault();
    node.ratio = clamp(target,low,high)/span;
    draw(); changed();
  });
  return view;
}

function makePane(node) {
  const el = document.createElement('section');
  el.className = 'pane';
  const frame = document.createElement('iframe');
  const loading = document.createElement('div');
  loading.className = 'pane-loading';
  const src = () => '/pane/?slot='+node.id+'&project='+node.project+node.route;
  const view = {el,frame,loading};
  function load() {
    loading.hidden=false;
    loading.textContent='正在打开'+label(node.route)+'…';
    frame.src=src();
    view.timer = setTimeout(() => {
      const retry = document.createElement('button');
      retry.textContent = '重新加载';
      retry.onclick = load;
      loading.replaceChildren('载入较慢 ',retry);
    },12000);
  }
  el.append(frame,loading);
  // A restored, maximized desk must not bootstrap three invisible applications.
  view.start=()=>{delete view.start;load()};
  return view;
}

function render() {
  const keep = new Set();
  function visit(node) {
    keep.add(node);
    if (!views.has(node)) {
      const v = node.axis ? makeDivider(node) : makePane(node);
      views.set(node,v);
      canvas.append(v.el);
    }
    if (node.axis) {
      const {el} = views.get(node);
      el.dataset.axis = node.axis;
      el.setAttribute('aria-orientation',node.axis==='x'?'vertical':'horizontal');
      el.setAttribute('aria-label',node.axis==='x'?'调整左右比例':'调整上下比例');
      visit(node.a); visit(node.b);
    }
  }
  visit(tree);
  for (const [node,v] of views) if (!keep.has(node)) {
    clearTimeout(v.timer);
    views.delete(node);
    v.el.remove();
  }
  draw(); decorate(); save();
}

function editing(node) {
  return views.get(node)?.frame.contentDocument?.documentElement.hasAttribute('data-board-draft');
}

function canLeave(nodes) {
  const draft = nodes.find(editing);
  if (!draft) return true;
  active=draft;
  render();
  views.get(active).el.scrollIntoView({block:'nearest',inline:'nearest'});
  views.get(active).frame.contentWindow.wwPane?.warn();
  return false;
}

function exit(node) {
  if (!canLeave(leaves(tree))) return;
  save();
  // This tab can reopen the same arrangement without sharing its private
  // routes with other browsers. Store no document, chat or annotation contents.
  try { sessionStorage.setItem('ww.last-desk.v1:'+collection,serialize(tree,node,false)); } catch {}
  // Keep the chosen board when returning to a single document.
  try {
    const suffix = ':pane:?slot='+node.id+'&project='+node.project;
    for (const key of Object.keys(sessionStorage))
      if (key.endsWith(suffix) && /^(workweft\.board|task-monitor\.project-view)\./.test(key))
        sessionStorage.setItem(key.slice(0,-suffix.length),sessionStorage.getItem(key));
  } catch { /* storage is optional */ }
  location.assign(projectURL(node.project,node.route,false));
}
function act(action,node=active) {
  if (!views.has(node)) return;
  endDrag();
  const parent = parentOf(tree,node);
  const other = parent.a===node ? parent.b : parent.a;
  if (action==='exit') return exit(node);
  if (action==='close') {
    if (parent===tree && !other.axis) return exit(other);
    if (!canLeave([node])) return;
    tree = replace(tree,parent,other);
    if (node===active) active=leaves(other)[0];
    zoom=false;
  } else if (action==='focus') {
    active=node; zoom=!zoom;
  } else if (action==='equal') {
    for (const n of views.keys()) if (n.axis) n.ratio=.5;
    zoom=false;
  } else if (action==='swap') {
    [parent.a,parent.b] = [parent.b,parent.a];
    zoom=false;
  } else if (action==='rotate') {
    parent.axis = parent.axis==='x' ? 'y':'x';
    zoom=false;
  } else if (action==='right' || action==='down') {
    const fresh = nextLeaf(tree,node.project);
    if (!fresh) {
      status.textContent='已达四格上限，请先关闭一格';
      return;
    }
    tree = replace(tree,node,pair(action==='right'?'x':'y',node,fresh));
    active = fresh; zoom=false;
  } else return;
  const before=new Map([...views.values()].filter(v=>v.frame && !v.el.hidden).map(v=>[v,v.rect]));
  render();
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches && document.documentElement.dataset.motion!=='off'){
    for(const [view,from] of before){
      const to=view.rect;
      if(!to||!from||view.el.hidden||!view.el.isConnected)continue;
      if(from.w===to.w&&from.h===to.h&&(from.x!==to.x||from.y!==to.y))
        view.el.animate([{transform:'translate('+(from.x-to.x)+'px,'+(from.y-to.y)+'px)'},{transform:'none'}],
          {duration:190,easing:'cubic-bezier(.22,.78,.26,1)'});
    }
  }
  views.get(active).el.scrollIntoView({block:'nearest',inline:'nearest'});
  status.textContent = zoom ? '已放大'+label(active.route) : '当前 '+leaves(tree).length+' 格，选中'+label(active.route);
}

// Sibling panels normally subscribe to the same revision. Share only the in-flight
// GET, never cache results or coalesce mutations. Reserving sockets keeps refresh responsive.
function watch(context,query) {
  const key=context.scope+':'+query;
  if (!polls.has(key)) {
    const task = scopedRequest('/api/v1/workspace'+query,{cache:'no-store',signal:AbortSignal.timeout(23000)},context)
      .then(async res => ({status:res.status,text:await res.text()}))
      .finally(() => polls.delete(key));
    polls.set(key,task);
  }
  return polls.get(key);
}

// Only automatic reads of the same project/revision may share an in-flight request.
const samples=new Map(), observations=new Map();
async function sample(context,collect,etag,devicesOnly) {
  async function fetchSample(){
    const headers=devicesOnly?{'X-Workweft-View':'devices'}:{};
    if(etag && !collect) headers['If-None-Match']=etag;
    const r=await scopedRequest(collect?'/api/v1/refresh':'/api/v1/current',
      {method:collect?'POST':'GET',cache:'no-store',headers,signal:AbortSignal.timeout(collect?30000:15000)},context);
    return {status:r.status,headers:r.headers,bytes:r.status===304?null:await r.arrayBuffer()};
  }
  const key=context.scope+(devicesOnly?':devices:':':full:')+etag;
  if(!collect&&!samples.has(key))samples.set(key,fetchSample().finally(()=>samples.delete(key)));
  const r=await (collect?fetchSample():samples.get(key));
  return new Response(r.bytes,{status:r.status,headers:r.headers});
}

async function observe(project,run){
  const last=observations.get(project);
  if(last?.pending){
    // The pane that began the GET might have been hidden before committing.
    // Elect a remaining visible caller exactly once rather than waiting a minute.
    if(await last.pending===false)return observe(project,run);
    return;
  }
  if(last && performance.now()-last.start<45000)return;
  const entry={start:performance.now()};
  entry.pending=run().then(completed=>{
    if(completed===false)observations.delete(project);
    return completed;
  }).catch(error=>{observations.delete(project);throw error})
    .finally(()=>{entry.pending=null});
  if(observations.size>24)observations.delete(observations.keys().next().value);
  observations.set(project,entry);
  return entry.pending;
}

function connect(child,notify,warn) {
  const node = leaves(tree).find(n => views.get(n).frame.contentWindow===child);
  if (!node || child.location.origin!==location.origin || child.location.pathname!=='/pane/') return;
  const view = views.get(node);
  const meta=name=>child.document.querySelector('meta[name="'+name+'"]')?.content;
  const context={projectId:meta('ww-project'),scope:meta('ww-scope')};
  if(!validProject(context.projectId)||!context.scope)return;
  if(node.project!==context.projectId){
    node.project=context.projectId;
    changed();
  }
  view.notify = notify;
  clearTimeout(view.timer);
  view.loading.hidden = true;
  view.el.classList.add('ready');
  notify(node===active,zoom);
  function sync() {
    if (!views.has(node)) return;
    const route=child.location.hash;
    if(!validRoute(route))return;
    const before=titleFor(node);
    if(node.route!==route){
      node.route=route;
      changed();
    }
    const title=child.document.title.replace(/ · Workweft 织程 Lite$/,'').trim();
    view.caption=child.document.documentElement.dataset.projectTitle ? title.slice(0,80) : '';
    if(titleFor(node)!==before)decorate();
  }
  sync();
  return {activate:()=>focusPane(node), act:cmd=>act(cmd,node),sync,watch:query=>watch(context,query),warn,
    sample:(...args)=>sample(context,...args),observe,appearance,
    get suspended(){return !views.has(node)||(zoom && node!==active)},
    get resizing(){return !!drag}
  };
}
function visit(route) {
  if (!validRoute(route)) return;
  const frame=views.get(active).frame;
  frame.contentWindow.location.hash=route;
}
jump.addEventListener('change',()=>{
  const target=leaves(tree).find(n=>String(n.id)===jump.value);
  if (!target) return;
  active=target;
  render();
  views.get(active).el.scrollIntoView({block:'nearest',inline:'nearest'});
  views.get(active).frame.focus({preventScroll:true});
});
window.workweftSplit = Object.freeze({act,visit,connect});
document.querySelector('.desk-tools').addEventListener('click',e => {
  const button=e.target.closest('[data-action]');
  if (button) act(button.dataset.action);
});
window.addEventListener('keydown',e => {
  if (e.key!=='Escape') return;
  if (drag) endDrag(true);
  else if (zoom) act('focus');
});
// Entering a child frame also fires blur on the parent. A late reader
// focus must not end pointer capture halfway across the screen.
window.addEventListener('blur',()=>{
  const gesture=drag;
  if(!gesture)return;
  queueMicrotask(()=>{
    if(drag!==gesture)return;
    if(!document.hasFocus() || document.hidden)endDrag();
    else if(document.activeElement?.tagName==='IFRAME' && gesture.el.hasPointerCapture(gesture.pointer))
      gesture.el.focus({preventScroll:true});
  });
});
document.addEventListener('visibilitychange',()=>{if(document.hidden && drag)endDrag()});
// Opening a second saved split URL can be a same-document navigation.
// Reuse surviving leaves so their scroll positions and unsent edits survive.
window.addEventListener('hashchange',()=>{
  if (location.hash===serialize(tree,active,zoom))return;
  const next=deserialize(location.hash);
  if(!next){save();return}
  const current=leaves(tree);
  const remaining=new Set(current);
  function reuse(node){
    if(node.axis)return pair(node.axis,reuse(node.a),reuse(node.b),node.ratio);
    const keep=current.find(p=>p.id===node.id && p.route===node.route && p.project===node.project);
    if(keep)remaining.delete(keep);
    return keep||node;
  }
  const restored=reuse(next.tree);
  if(!canLeave([...remaining]))return;
  endDrag(true);
  tree=restored;
  active=leaves(tree).find(n=>n.id===next.active.id);
  zoom=next.zoom;
  render();
  views.get(active).el.scrollIntoView({block:'nearest',inline:'nearest'});
});
window.addEventListener('pagehide',save);
new ResizeObserver(draw).observe(desk);
render();
