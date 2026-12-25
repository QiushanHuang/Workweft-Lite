import {wireDialogDismiss} from './navigation.js';
import {safe,fmt,percent} from './format.js';
import {renderChart} from './board-charts.js';

export const charts = ['trend','comparison','resources','distribution'];
export const bindings = {tasks:'tasks',devices:'devices',agents:'sources',comparison:'tasks',trend:'tasks',resources:'devices'};

// Widths are the same units the editor persists. Templates only create drafts.
export const templates = [
  ['charts','图表总览',[['trend',2],['distribution',1],['comparison',2],['resources',1]]],
  ['compute','计算跟踪',[['tasks',2],['devices',1],['trend',3]]],
  ['study','研究进展',[['projects',1],['research',2],['comparison',2],['distribution',1]]],
  ['team','协作跟踪',[['brief',2],['agents',1],['tasks',3]]],
  ['fleet','设备巡览',[['resources',2],['devices',1],['tasks',3]]],
  ['blank','自由组合',[]],
];

function miniCard(card,data) {
  const kind=card.kind;
  if(charts.includes(kind))return renderChart(card,data,{mini:true});
  const names=rows=>rows.length?rows.slice(0,3).map(t=>'<span>'+safe(t)+'</span>').join(''):'<small>待关联</small>';
  const pick=rows=>(rows||[]).filter(r=>!card.source||r.id===card.source);
  if(kind==='projects')return '<b>'+fmt(data.coverage?.present)+'</b><small>有数据</small>';
  if(kind==='research')return names([data.reportName||'研究与证据',data.reportCount||'待核对']);
  if(kind==='tasks')return pick(data.tasks).slice(0,4).map(t=>'<span class="wg-meter"><i style="width:'+percent(t.done,t.target)+'%"></i></span>').join('')||'<small>暂无进度</small>';
  if(kind==='devices')return names(pick(data.devices).map(d=>d.title+(d.cpu!=null?' · '+fmt(d.cpu)+'%':'')));
  if(kind==='agents')return names(pick(data.sources?.length||card.source?data.sources:data.chatItems).map(d=>d.title));
  return names((data.brief?.lines||[]).map(l=>l.source));
}

// Complete rows stretch an orphan at a wrap. A single card also fills the row.
export function spans(cards,cols=3) {
  const widths=cards.map(c=>cols===1?1:cols===2?(c.width===3?2:1):c.width);
  let count=0;
  widths.forEach((w,i)=>{
    if(count+w>cols){widths[i-1]+=cols-count;count=0;}
    count+=w;
    if(count===cols)count=0;
  });
  if(count)widths[widths.length-1]+=cols-count;
  return widths;
}

export function openGallery({dialog,mode,data,original,kinds,current,choose}) {
  const adding=mode==='add', creating=mode==='create';
  const heading=adding?'添加模块':creating?'新建看板':'切换看板';
  const layout=[...original.querySelectorAll('[data-ww-item]:not([data-ww-hidden])')].map(el=>({
    title:kinds[el.dataset.wwItem][0],kind:el.dataset.wwItem,width:el.hasAttribute('data-ww-wide')?3:1,source:''}));
  const items=adding?[...charts,...Object.keys(kinds).filter(k=>!charts.includes(k))].map(kind=>({
    id:kind,title:kinds[kind][0],cards:[{kind,width:3,source:''}]})):
    creating?templates.map(([id,title,cards])=>({id,title,cards:cards.map(([kind,width])=>({title:kinds[kind][0],kind,width,source:''}))})):
    [{title:'默认看板',id:'',cards:layout},...data.boards];
  const tile=(item,i)=>{
    const active=!adding&&!creating&&current===item.id;
    const cols=item.id===''?2:3;
    const shown=item.cards.slice(0,6);
    const widths=item.id===''?shown.map((c,i)=>c.width===3||layout.length===1?2:1):spans(shown,cols);
    const contents=shown.map((card,j)=>'<div class="wg-mini" style="grid-column:span '+widths[j]+'">'
      +(!adding?'<strong>'+safe(card.title)+'</strong>':'')
      +'<div class="wg-values">'+miniCard(card,data)+'</div></div>').join('');
    const info=active?'当前':adding?(charts.includes(item.id)?'图表':'信息'):item.cards.length?item.cards.length+' 个模块':'空白';
    const rows=Math.max(1,Math.ceil(widths.reduce((a,b)=>a+b,0)/cols));
    return '<article class="wg-tile" data-group="'+(charts.includes(item.id)?'chart':'info')+'"'+(active?' data-active':'')+'>'
      +'<div class="wg-shot" '+(rows>2?'data-dense ':'')+'aria-hidden="true" inert style="--cols:'+cols+';--rows:'+rows+'">'+(contents||'<span>从空白看板开始</span>')+'</div>'
      +'<div class="wg-label"><button type="button" data-wg-index="'+i+'" data-wg-choice="'+safe(item.id)+'"'
      +(active?' aria-current="true"':'')+'>'+safe(item.title)+'</button><small>'+info+'</small></div>'
      +(!adding&&item.cards.length?'<p>'+safe(item.cards.map(c=>c.title).join(' · '))+'</p>':'')+'</article>';
  };
  dialog.setAttribute('closedby','any');
  wireDialogDismiss(dialog);
  dialog.dataset.mode=mode;
  dialog.innerHTML='<header><h2 id="wg-title">'+heading+'</h2>'
    +(adding?'<div role="group" aria-label="筛选模块">'+[['all','全部'],['chart','图表'],['info','信息']].map(([id,label])=>
      '<button type="button" data-wg-filter="'+id+'" aria-pressed="'+(id==='all')+'">'+label+'</button>').join('')+'</div>':'')
    +'<button type="button" data-wg-close>关闭</button></header><div class="wg-list">'+items.map(tile).join('')+'</div>'
    +(!adding&&!creating?'<footer><button type="button" data-wg-new>＋ 新建看板</button></footer>':'');
  dialog.onclick=e=>{
    if(e.target.closest('[data-wg-close]')){dialog.close();return;}
    const filter=e.target.closest('[data-wg-filter]');
    if(filter){
      for(const b of dialog.querySelectorAll('[data-wg-filter]'))b.setAttribute('aria-pressed',String(b===filter));
      for(const tile of dialog.querySelectorAll('[data-group]'))tile.hidden=filter.dataset.wgFilter!=='all'&&tile.dataset.group!==filter.dataset.wgFilter;
      return;
    }
    if(e.target.closest('[data-wg-new]')){dialog.close();choose('new');return;}
    // Press effects can move hit-testing from the label to its containing tile.
    // The entire tile represents one choice, including the non-interactive thumbnail.
    const selected=e.target.closest('.wg-tile:not([hidden])')?.querySelector('[data-wg-index]');
    if(!selected)return;
    dialog.close();
    choose(mode,items[Number(selected.dataset.wgIndex)]);
  };
  dialog.showModal();
  dialog.querySelector('.wg-list').scrollTop=0;
  const start=dialog.querySelector('[data-active] button') || dialog.querySelector('[data-wg-index]');
  start?.focus({preventScroll:true});
  start?.closest('.wg-tile').scrollIntoView({block:'nearest'});
}
