import {collection, projectId, projectURL} from './scope.js';
import {label,validRoute,leaf,pair,serialize,deserialize,leaves} from './split-model.js';

// Keep the original cascade order but skip unrelated route sheets.
// On first use the link stays in place and is reused on later visits.
function enableStyles(){
  const name=location.hash.slice(1).split(/[/?]/,1)[0] || (location.hash?'tasks':'projects');
  for(const sheet of document.querySelectorAll('link[data-pages]:not([href])')){
    if(!sheet.dataset.pages.split(' ').includes(name))continue;
    sheet.onerror=()=>{sheet.removeAttribute('rel');sheet.removeAttribute('href')};
    sheet.rel='stylesheet';
    sheet.href=sheet.dataset.src;
  }
}
enableStyles();
window.addEventListener('hashchange',enableStyles);
const isPane = location.pathname==='/pane/';
const hash = () => validRoute(location.hash) ? location.hash : '#projects';
const options = document.querySelector('#split-choices');
function warn() {
  const notice = document.querySelector('#split-warning');
  if (!notice.matches(':popover-open')) notice.showPopover();
  notice.querySelector('a').focus();
}
function start(mode) {
  if (!['right','down','mix','grid'].includes(mode)) return;
  options.hidePopover?.();
  if (document.documentElement.hasAttribute('data-board-draft')) return warn();
  location.assign('/split/?project='+projectId+'&mode='+mode+hash());
}
function panel() {
  document.documentElement.dataset.pane='true';
  const nav = document.querySelector('.workspace-menu');
  const close = document.querySelector('#pane-close');
  const focus = document.querySelector('#pane-focus');
  const caption = nav.querySelector('span');
  let focused=false, suspended=false;
  const controller = window.parent.workweftSplit?.connect(window,(selected,zoom) => {
    document.documentElement.toggleAttribute('data-active-pane',selected);
    const next=zoom&&!selected;
    if(next!==suspended){
      suspended=next;
      document.dispatchEvent(new Event('ww-pane-visibility'));
    }
    if(focused===zoom && focus.hasAttribute('aria-pressed'))return;
    focused=zoom;
    focus.title = zoom?'恢复分屏':'放大此格';
    focus.setAttribute('aria-label',focus.title);
    focus.setAttribute('aria-pressed',String(zoom));
    focus.querySelector('path').setAttribute('d', zoom ? 'M6 2v4H2m12 0h-4V2M2 10h4v4m4 0v-4h4' : 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4');
  },warn);
  if (!controller) {
    location.replace(projectURL(projectId,hash(),false));
    return;
  }
  window.wwPane = controller;
  const update = () => {
    const text=label(hash());
    if(caption.textContent!==text)caption.textContent=text;
    nav.title = '切换此格的模块';
    controller.sync();
  };
  update();
  new MutationObserver(controller.sync).observe(document.querySelector('title'),{childList:true,subtree:true,characterData:true});
  window.addEventListener('hashchange',update);
  window.addEventListener('pageshow',update);
  // Matrix details and library filters can replace their URL without a hashchange.
  for (const method of ['replaceState','pushState']) {
    const original = history[method].bind(history);
    history[method] = (...args) => { original(...args); update(); };
  }
  // The report and matrix may move focus when data arrives. Only user input
  // selects a pane, otherwise a slow sibling can steal the next native command.
  for (const type of ['pointerdown','keydown']) window.addEventListener(type,e=>{
    if (e.isTrusted) controller.activate();
  },true);
  window.addEventListener('blur',()=>{
    const target = document.activeElement;
    if (target?.matches('iframe:hover')) controller.activate();
  });
  focus.addEventListener('click',()=>controller.act('focus'));
  close.addEventListener('click',()=>controller.act('close'));
  window.addEventListener('keydown',e=>{
    if (e.key==='Escape' && focused && !e.defaultPrevented &&
        !document.querySelector('dialog[open], :popover-open, #open-notes[aria-expanded=true]')) controller.act('focus');
  });
  document.addEventListener('click',e=>{
    const link=e.target.closest('a[href]');
    if (!link || e.defaultPrevented || link.download || link.origin!==location.origin) return;
    if (!['/','/pane/'].includes(link.pathname)) return;
    if (!validRoute(link.hash)) return;
    if (link.target==='_blank' || e.ctrlKey || e.metaKey || e.shiftKey) {
      const old = link.getAttribute('href');
      link.href=projectURL(new URLSearchParams(link.search).get('project')||projectId,link.hash,false);
      setTimeout(()=>link.setAttribute('href',old),0);
    } else if (link.pathname==='/') {
      e.preventDefault();
      location.hash=link.hash;
    }
  },true);
}
document.querySelector('#split-warning a').addEventListener('click',()=>document.querySelector('#split-warning').hidePopover());
if (isPane) panel();
else {
  window.workweftSplit = Object.freeze({act:start});
  const latest=()=>{
    try{return deserialize(sessionStorage.getItem('ww.last-desk.v1:'+collection))}catch{return null}
  };
  options.addEventListener('beforetoggle',event=>{
    if(event.newState!=='open')return;
    const last=latest();
    const restore=options.querySelector('[data-open-pair=last]');
    restore.hidden=!last;
    if(last)restore.textContent='恢复上次分屏 · '+leaves(last.tree).map(n=>label(n.route)).join(' / ');
    options.querySelector('[data-open-pair=compare] span').textContent=
      hash().startsWith('#research')?'与当前任务对照':'与研究报告对照';
  });
  document.addEventListener('click',event=>{
    const button=event.target.closest('button[data-split],button[data-open-pair]');
    if(!button || event.defaultPrevented)return;
    if(button.dataset.split)return start(button.dataset.split);
    options.hidePopover?.();
    if(document.documentElement.hasAttribute('data-board-draft'))return warn();
    const mode=button.dataset.openPair;
    let saved=mode==='last' ? latest() : null;
    if(!saved){
      const monitor=mode==='monitor', vertical=window.innerWidth<760;
      const first=leaf(1,monitor && !hash().startsWith('#/')?'#/':hash());
      const second=leaf(2,monitor?'#devices':hash().startsWith('#research')?'#/':'#research');
      saved={tree:pair(vertical?'y':'x',first,second,vertical ? .5 : .58),active:first,zoom:false};
    }
    location.assign('/split/?project='+projectId+serialize(saved.tree,saved.active,saved.zoom));
  });
}
