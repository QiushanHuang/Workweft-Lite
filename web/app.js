import {request, scopedKey, projectId} from './scope.js';
import {initProjects, checkProjectRoute} from './projects.js';
import {safe, href, deviceHref, hierarchyTiles, viewPaused, onViewActivity, shortDate} from './format.js';
import {initUiPrefs, watchToolbar, wireWorkspaceNav, matrixNavigation, rememberReadingState, optionsMenu,
        wireDialogDismiss, readingPosition, restorePosition} from './navigation.js';
import {installTaskMenu, layoutWorkspace} from './layout.js';
import {deviceOverview, deviceDetail, drawCharts, fleetPanel, updateFleet, patchDevicePage, devicePauseControl} from './devices.js';
import {boardShell, fillBoard, initWorkspace, refreshBoard} from './workspace.js';
import {mountBoards} from './boards.js';
import {bindCharts} from './board-charts.js';
import {mountActivity} from './activity.js';
import {initNotes} from './notes.js';
import {projectPage, taskPage, historyPage, reportsPage, action} from './views.js';

const select = q => document.querySelector(q);
const main=select('#main'), fleet=select('#fleet'), interval=select('#refresh-interval');
const refreshButton=select('#refresh-now'), banner=select('#snapshot-banner');
const preferences=select('#view-options');
const route=()=>location.hash || '#projects';
const storageKey=scopedKey('workweft.public.refresh');
let data, previousRoute, dispose, etag, busy=false, timer, retry=false, held=false, seconds=20;
let devicePage=0, queue='all', activeDevice, resizing, toastTimer;
const positions = new Map();
installTaskMenu(main);
const projects=initProjects(main,notice,()=>refresh(true),()=>data);
select('#markdown').href='/snapshot.md?project='+encodeURIComponent(projectId);
const restoreGrid=matrixNavigation(main);
const scrollWatch=new ResizeObserver(()=>{
  if(activeDevice && !viewPaused() && !window.wwPane?.resizing) {
    cancelAnimationFrame(resizing);
    resizing=requestAnimationFrame(()=>{if(activeDevice)drawCharts(main,activeDevice,data.captured_at);});
  }
});
scrollWatch.observe(main);
function notice(message) {
  const root=select('#notice');
  root.textContent=message;
  root.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{root.hidden=true;},2500);
}
function isDevice() { return route().startsWith('#device'); }
function stopReader() {
  document.body.classList.remove('reading-full');
  const toggle=main.querySelector('[data-focus-reader]');
  if(toggle){ toggle.textContent='专注阅读'; toggle.setAttribute('aria-pressed','false'); }
}
function filterList(input) {
  const list=main.querySelector(input.dataset.filterList);
  if(!list)return;
  let total=0;
  for(const el of list.children) {
    el.hidden=!el.textContent.toLowerCase().includes(input.value.trim().toLowerCase());
    if(!el.hidden)total++;
  }
  const label=main.querySelector('.th-result-count');
  if(label)label.textContent=total+' 项';
}
function updateBoard(first) {
  if(first){
    main.innerHTML=boardShell();
    dispose=mountBoards(main.querySelector('[data-wb-host]'),{project:data.project.id,scope:main.querySelector('.ww-home')});
  }
  projects.render();
  if(first)void projects.load();
  const taskLabel=main.querySelector('[data-ww-item=tasks] h2');
  if(!taskLabel.querySelector('small'))taskLabel.insertAdjacentHTML('beforeend','<small class="project-owner"></small>');
  taskLabel.querySelector('small').textContent=data.project.title;
  fillBoard(main,{projects:[data.project],local:data.local_project});
  refreshBoard(main);
  if(!first)window.dispatchEvent(new Event('observer-change'));
}
function paint(changed=true) {
  if(!data || !checkProjectRoute())return;
  const dest=route();
  const first=previousRoute!==dest;
  if(first){
    if(previousRoute)positions.set(previousRoute,readingPosition(main,true));
    if(positions.size>80)positions.delete(positions.keys().next().value);
    previousRoute=dest;
    dispose?.();
    dispose=null;
    queue='all';
    devicePage=0;
    stopReader();
  }
  const [area,id,sub]=dest.split('?')[0].slice(1).split('/').map(value=>{
    try {return decodeURIComponent(value);}catch{return '';}
  });
  const restore=first?null:rememberReadingState(main);
  const currentFilter=first?'':main.querySelector('[data-filter-list]')?.value;
  const project=data.project;
  let view=area || 'task', tab=area || 'tasks', headline='', html='', addRail=false;
  activeDevice=null;
  const parts=[['项目看板','#projects'],[project.title,'#projects/'+project.id]];
  if(area==='projects' && !id){
    parts.length=0;
    headline='项目看板';
    document.body.dataset.view='projects';
    updateBoard(first);
  }else if(area==='projects'){
    headline=project.title;
    html=projectPage(data,sub==='data');
  }else if(area==='research'||area==='library'){
    headline=area==='research'?'研究与证据':'资料库';
    html=reportsPage(data,id,sub,area==='library');
  }else if(area==='agents'){
    document.body.dataset.view='agents';
    headline='项目对话';
    if(first||changed){
      dispose?.();
      dispose=mountActivity(main,data);
      headline=main.querySelector('h1')?.textContent||headline;
    }
  }else if(area==='history'){
    headline='历史任务';
    html=historyPage(data);
  }else if(area==='devices'||area==='device'){
    tab='devices';
    activeDevice=data.devices.find(d=>d.id===id);
    const tools=devicePauseControl(held);
    if(activeDevice){
      view='device'; addRail=true;
      headline=activeDevice.title;
      parts.push(['设备与连接','#devices']);
      html=deviceDetail(activeDevice,data,devicePage,queue,tools);
    }else{
      view='fleet'; headline='设备与连接';
      html=deviceOverview(data,tools) + (data.devices.length?'':'<p class="empty-state">快照未附设备读数</p>');
    }
  }else if(!area){
    const task=id?data.tasks.find(t=>t.id===id):data.tasks.find(t=>!t.archived);
    if(task?.archived)tab='history';
    headline=task?.title||'任务总览';
    if(task)parts.push(task.archived?['历史任务','#history']:['任务总览','#/']);
    if(task && sub){
      parts.push([task.title,href(task.id)]);
      headline=task.groups.flatMap(g=>g.items).find(i=>i.id===sub)?.title || '条目详情';
    }
    addRail=!!task && data.devices.length>0;
    html=id&&!task?'<p class="empty-state">该任务已不在快照中。</p>'+action('#/','返回任务总览'):taskPage(data,task,sub);
  }else{
    headline='未找到页面';
    html=action('#projects','返回项目看板');
  }
  document.body.dataset.view=view;
  main.parentElement.classList.toggle('lite-wide',!addRail);
  for(const anchor of document.querySelectorAll('[data-tab]')){
    if(anchor.dataset.tab===tab)anchor.setAttribute('aria-current','page');
    else anchor.removeAttribute('aria-current');
  }
  document.documentElement.dataset.projectTitle=project.title;
  document.title=headline+(project.title===headline?'':' · '+project.title)+' · Workweft 织程 Lite';
  if(parts.length && headline!==project.title)parts.push([headline]);
  const trail=select('#crumbs');
  trail.innerHTML=parts.length?hierarchyTiles(parts):'';
  trail.hidden=!parts.length;
  if(html && (first || !isDevice() || !patchDevicePage(main,html,view==='fleet'))){
    main.innerHTML=html;
  }
  const side=addRail?fleetPanel(data.devices,activeDevice?.id):'';
  if(fleet.innerHTML!==side){
    const keep=first?null:rememberReadingState(fleet);
    updateFleet(fleet,side);
    keep?.();
  }
  if(currentFilter) {
    const input=main.querySelector('[data-filter-list]');
    if(input){input.value=currentFilter;filterList(input);}
  }
  layoutWorkspace(main,view);
  restoreGrid();
  if(activeDevice)drawCharts(main,activeDevice,data.captured_at);
  if(first){
    if(positions.has(dest))restorePosition(main,positions.get(dest));
    else window.scrollTo({top:0,behavior:'instant'});
    if(id==='questions' && sub){
      const q=document.getElementById('question-'+sub);
      q?.focus({preventScroll:true});
      q?.scrollIntoView({block:'nearest'});
    }
  }else restore?.();
  window.wwPane?.sync();
}

function stamp(error='') {
  const message=error||data?.collection_error||'';
  const when=data?shortDate(data.captured_at):'';
  select('#sample-time').textContent=data?'来源时间 '+when+' · UTC+8':'暂无快照';
  const source=data?.demo?'合成演示 · '+data.project.title:data?.local_project?'本地规划 · 仅记录，不执行或调度任务':'输入快照 · '+(data?.project.title||'');
  banner.textContent=[data?source:null,message,when?(data?.local_project?'更新 ':'快照 ')+when+' (UTC+8)':''].filter(Boolean).join('　');
  banner.classList.toggle('is-error',!!message);
  banner.hidden=!data&&!message;
}
function schedule(){
  clearTimeout(timer);
  if(seconds && !viewPaused() && !(isDevice() && held)) timer=setTimeout(()=>refresh(),seconds*1000);
}
async function refresh(manual=false){
  if(busy){if(manual)retry=true;return;}
  busy=true;
  clearTimeout(timer);
  if(manual)refreshButton.setAttribute('aria-busy','true');
  try{
    let incoming;
    try{
      incoming=window.wwPane ? await window.wwPane.sample(manual,etag,false)
        : await request(manual?'/api/v1/refresh':'/api/v1/current',{
          method:manual?'POST':'GET',headers:(!manual&&etag)?{'If-None-Match':etag}:{},
          cache:'no-store',signal:AbortSignal.timeout(12000)});
      if(!incoming.ok && incoming.status!==304)throw new Error();
      if(incoming.status!==304){
        const next=await incoming.json();
        if(next.project.id!==projectId)throw new Error('项目已切换，请刷新页面');
        const tag=incoming.headers.get('ETag');
        const changed=!data||tag!==etag||!tag;
        // Compare only the relevant data for long-lived reading and editing views.
        const sameContent = data && (route().startsWith('#research') || route().startsWith('#library')) &&
          JSON.stringify([data.reports,data.questions])===JSON.stringify([next.reports,next.questions]);
        data=next;etag=tag||etag;
        stamp();
        if(changed&&!sameContent) paint(true);
        else if(manual && main.querySelector('.ww-home'))updateBoard(false);
      }else stamp();
      if(main.querySelector('.ww-home'))void projects.load();
      if(manual)notice(data?.collection_error||(data.local_project?'已核对本机规划 · ':'已核对快照 · ')+shortDate(data.captured_at));
    }catch(err){
      if(incoming?.ok)throw err;
      stamp('无法读取数据源，请检查本机服务');
      if(!data)main.innerHTML='<button data-retry>重新连接</button>';
    }
  }finally{
    busy=false;
    refreshButton.removeAttribute('aria-busy');
    if(retry){retry=false;void refresh(true);}else schedule();
  }
}
function setIntervalValue(raw,save=true){
  const s=raw.trim().toLowerCase();
  const parsed=/^(\d+)\s*(s|m|min|h)?$/.exec(s);
  const value=['关闭','off','0'].includes(s)?0:parsed&&Number(parsed[1])*({h:3600,min:60,m:60}[parsed[2]]||1);
  if(value==null || !Number.isSafeInteger(value) || value<0 || value>86400){
    select('#interval-status').textContent='请输入 1 秒至 24 小时，如 5s、10min，或 0 关闭。';
    interval.setAttribute('aria-invalid','true');
    return;
  }
  seconds=value;
  interval.value=value?s:'关闭';
  interval.removeAttribute('aria-invalid');
  select('#interval-status').textContent=value?'每 '+interval.value+' 读取快照':'已关闭自动刷新';
  for(const b of document.querySelectorAll('[data-interval-preset]'))b.setAttribute('aria-pressed',String(b.dataset.intervalPreset===interval.value));
  if(save)try{localStorage.setItem(storageKey,interval.value);}catch{}
  schedule();
}
interval.addEventListener('change',()=>setIntervalValue(interval.value));
interval.addEventListener('keydown',e=>{if(e.key==='Enter')interval.blur();});
preferences.addEventListener('click',e=>{
  const preset=e.target.closest('[data-interval-preset]');
  if(preset)setIntervalValue(preset.dataset.intervalPreset);
});
refreshButton.addEventListener('click',()=>refresh(true));
main.addEventListener('input',e=>{if(e.target.matches('[data-filter-list]'))filterList(e.target);});
main.addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(!button)return;
  const d=button.dataset;
  if('retry' in d||d.projAction==='refresh')void refresh(true);
  if('devicePause' in d){held=!held;paint(false);schedule();}
  if('queueScope' in d){queue=queue===d.queueScope?'all':d.queueScope;paint(false);}
  if('page' in d){devicePage=Number(d.page);paint(false);}
  if('focusReader' in d){
    if(document.body.classList.contains('reading-full'))stopReader();
    else{
      document.body.classList.add('reading-full');
      button.textContent='退出专注';
      button.setAttribute('aria-pressed','true');
    }
  }
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')stopReader();});
select('.skip-main').addEventListener('click',e=>{e.preventDefault();main.focus();});
window.addEventListener('hashchange',()=>{paint();schedule();});
window.addEventListener('ww-layout',()=>{
  layoutWorkspace(main,document.body.dataset.view);
  const frame=main.querySelector('.reader iframe');
  if(!frame)return;
  const url=new URL(frame.src);
  const prefs=document.documentElement.dataset;
  url.searchParams.set('size',prefs.readerSize);
  url.searchParams.set('width',prefs.readerWidth);
  if(frame.src!==url.href)frame.src=url.href;
});
onViewActivity(()=>{schedule();if(!viewPaused()&&seconds&&!(held&&isDevice()))void refresh();});
initUiPrefs();
watchToolbar();
wireWorkspaceNav();
optionsMenu(select('#options-open'),preferences);
window.addEventListener('ww-storage-change',()=>{
  if(!data)return;
  if(isDevice())paint(false);
  else if(fleet.childElementCount){
    const restore=rememberReadingState(fleet);
    updateFleet(fleet,fleetPanel(data.devices));
    restore();
  }
});
initWorkspace(main,changed=>{
  if(changed.includes('agents'))window.dispatchEvent(new Event('observer-change'));
  if(changed.includes('projects')){
    void projects.load();
    void refresh(true);
  }
});
initNotes(main);
bindCharts(main,new AbortController().signal);
try{setIntervalValue(localStorage.getItem(storageKey)||'20s',false);}catch{setIntervalValue('20s',false);}
if(checkProjectRoute())void refresh();

const finder=select('#finder'), input=select('#find-input'), results=select('#find-results');
wireDialogDismiss(finder);
select('#find-open').removeAttribute('commandfor');
function search(){
  const rows=[];
  for(const link of document.querySelectorAll('[data-tab]'))rows.push(['页面',link.textContent,link.hash]);
  for(const task of data?.tasks||[]){
    rows.push(['任务',task.title,href(task.id)]);
    for(const group of task.groups)for(const item of group.items){
      rows.push([group.title,item.title,href(task.id,item.id)]);
      for(const job of item.jobs||[])rows.push(['作业',job.id+' · '+item.title,href(task.id,item.id)]);
    }
  }
  for(const d of data?.devices||[])rows.push(['设备',d.title,deviceHref(d.id)]);
  for(const report of data?.reports||[])rows.push(['报告',report.title,'#research/report/'+report.id]);
  for(const c of data?.conversations||[])rows.push(['对话',c.title,'#agents/chats?thread='+encodeURIComponent(c.id)]);
  const term=input.value.trim().toLowerCase();
  const matches=rows.filter(row=>row.join(' ').toLowerCase().includes(term));
  select('#find-status').textContent=matches.length>30?'显示前 30 项，共 '+matches.length+' 项':matches.length+' 项';
  results.innerHTML=matches.slice(0,30).map(([kind,label,url],i)=>
    `<a href="${safe(url)}" role="option" id="result-${i}" aria-selected="${i===0}"><small>${safe(kind)}</small> ${safe(label)}</a>`).join('');
  input.setAttribute('aria-activedescendant',matches.length?'result-0':'');
  results.scrollTop=0;
}
function find(){
  if(finder.open)return;
  input.value='';
  search();
  finder.showModal();
  input.focus();
}
select('#find-open').addEventListener('click',find);
if(/Mac/.test(navigator.platform))select('#find-key').textContent='⌘ K';
document.addEventListener('keydown',e=>{
  if(!e.isComposing && (e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='k'){e.preventDefault();find();}
});
input.addEventListener('input',search);
input.addEventListener('keydown',e=>{
  if(e.isComposing || !results.childElementCount)return;
  const current=results.querySelector('[aria-selected=true]');
  if(e.key==='Enter'){e.preventDefault();current?.click();return;}
  if(!['ArrowDown','ArrowUp'].includes(e.key))return;
  e.preventDefault();
  const next=e.key==='ArrowDown'?(current.nextElementSibling||results.firstElementChild):(current.previousElementSibling||results.lastElementChild);
  current.setAttribute('aria-selected','false');
  next.setAttribute('aria-selected','true');
  input.setAttribute('aria-activedescendant',next.id);
  next.scrollIntoView({block:'nearest'});
});
results.addEventListener('click',()=>finder.close());
