import {request, projectId, projectURL, validProject} from './scope.js';
import {safe, shortDate} from './format.js';
import {leaf, pair, serialize} from './split-model.js';

const endpoint='/api/v1/projects';
const sources={demo:'合成演示',file:'输入快照',local:'本地规划'};
const isPane=location.pathname==='/pane/';
const canLeave=()=>!document.documentElement.hasAttribute('data-board-draft');

// Each project gets a fresh document. Hash navigation stays local to that
// project, so older reports, drafts, and slow requests cannot follow a switch.
export function checkProjectRoute(){
  const match=location.hash.match(/^#projects\/([^/?]+)/);
  let target=projectId;
  if(match){
    try{target=decodeURIComponent(match[1]);}catch{target='';}
    if(!validProject(target)){
      history.replaceState(null,'','#projects');
      return true;
    }
  }
  if(target!==projectId){
    if(!canLeave()){
      history.replaceState(null,'','#projects');
      document.querySelector('#split-warning').showPopover();
      return true;
    }
    location.replace(projectURL(target,location.hash));
    return false;
  }
  if(!new URLSearchParams(location.search).has('project')){
    history.replaceState(null,'',projectURL(projectId, location.hash || '#projects'));
  }
  return true;
}

function comparison(id){
  const a=leaf(1,'#projects',projectId), b=leaf(2,'#projects',id);
  return '/split/?project='+projectId+serialize(pair(innerWidth<760?'y':'x',a,b),a,false);
}

async function post(body){
  const res=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({...body,project:projectId}),signal:AbortSignal.timeout(8000)});
  const reply=await res.json();
  if(!res.ok)throw Object.assign(new Error(reply.error||'未保存，请刷新后重试'),{status:res.status});
  return reply;
}

function overview(projects){
  const repeated=new Set(projects.filter((p,i)=>projects.some((q,j)=>i!==j&&q.title===p.title)).map(p=>p.title));
  const title=p=>safe(p.title)+(repeated.has(p.title)?' · '+safe(p.id):'');
  const options=projects.map(p=>'<option value="'+p.id+'"'+(p.id===projectId?' selected':'')+'>'+title(p)+'</option>').join('');
  const cards=projects.map(p=>{
    const current=p.id===projectId;
    const when=shortDate(p.captured_at);
    return '<article class="project-row"'+(current?' data-current':'')+'>'
      +'<a data-select-project="'+p.id+'" href="'+safe(projectURL(p.id,'#projects/'+p.id))+'"'
      +(current?' aria-current="true"':'')+'><strong>'+title(p)+'</strong>'
      +'<span>'+sources[p.source]+' · 当前任务 '+p.active+(p.planned?'（含本地规划 '+p.planned+'）':'')+' · 历史 '+p.archived+'</span>'
      +'<time>'+when+(p.warning?' · 保留上次有效快照':'')+'</time></a>'
      +(!current&&!isPane?'<a data-compare-project="'+p.id+'" class="project-compare" href="'+safe(comparison(p.id))
        +'" aria-label="与 '+title(p)+' 分屏"><i class="scheme right" aria-hidden="true"></i>分屏</a>':'')
      +'</article>';
  }).join('');
  return '<div class="project-tools"><label>当前项目<select data-project-select aria-label="当前项目">'+options+'</select></label>'
    +'<button type="button" data-project-list aria-expanded="false" aria-controls="project-list">全部项目 · '+projects.length+'</button>'
    +'<button type="button" data-plan="create_project">新建项目</button>'
    +'<button type="button" data-plan="add_task">添加任务</button></div>'
    +'<section id="project-list" aria-label="全部项目" hidden>'+cards+'</section>';
}

export function initProjects(main,notice,onSaved,getData){
  let catalog, loading, previous;
  const modal=document.createElement('dialog');
  modal.className='project-dialog';
  modal.setAttribute('aria-labelledby','plan-heading');
  document.body.append(modal);
  function render(){
    const host=main.querySelector('[data-projects-panel]');
    if(!host || !catalog)return;
    const markup=overview(catalog.projects);
    if(previous===markup&&host.firstElementChild)return;
    previous=markup;
    const expanded=host.querySelector('[data-project-list]')?.getAttribute('aria-expanded')==='true';
    const active=host.contains(document.activeElement)?document.activeElement:null;
    const focus=active && [...active.attributes].find(a=>a.name.startsWith('data-'));
    host.innerHTML=markup;
    if(expanded)toggleList(true);
    if(focus)host.querySelector('['+focus.name+'="'+CSS.escape(focus.value)+'"]')?.focus({preventScroll:true});
  }
  function toggleList(open){
    const button=main.querySelector('[data-project-list]');
    button.setAttribute('aria-expanded',String(open));
    main.querySelector('#project-list').hidden=!open;
  }
  async function load(){
    if(loading)return loading;
    loading=(async()=>{
      try{
        const res=await request(endpoint,{cache:'no-store',signal:AbortSignal.timeout(8000)});
        if(!res.ok)throw new Error();
        const next=await res.json();
        if(next.current!==projectId||!next.projects.some(p=>p.id===projectId))throw new Error();
        catalog=next;
        render();
        return true;
      }catch{
        const host=main.querySelector('[data-projects-panel]');
        if(host&&!host.firstElementChild)host.innerHTML='<button data-retry>项目清单不可用，点击重试</button>';
        return false;
      }
    })().finally(()=>{loading=null;});
    return loading;
  }
  function blocked(){
    if(canLeave())return false;
    const warning=document.querySelector('#split-warning');
    if(!warning.matches(':popover-open'))warning.showPopover();
    warning.querySelector('a').focus();
    return true;
  }
  async function choose(id,hash='#projects'){
    if(blocked() || !validProject(id))return;
    if(!isPane){
      try{await post({action:'select',selected:id});}
      catch{notice('无法记住选择，请刷新后重试');return;}
    }
    if(!blocked())location.assign(projectURL(id,hash));
  }
  function copyHandoff(id){
    const data=getData();
    const task=id&&data?.tasks.find(t=>t.id===id);
    if(!data || (id&&!task))return notice('请先核对当前项目与任务');
    const context={project_id:projectId,project_title:data.project.title,
      source:data.local_project?'local':data.demo?'demo':'file',captured_at:data.captured_at,
      warning:data.collection_error||null};
    if(task)Object.assign(context,{task_id:task.id,title:task.title,local_plan:!!task.local_plan,
      observed_at:task.observed_at,done:task.done,target:task.target});
    const prompt='先用 list_projects 与 get_dashboard 核对 project_id，根据 workweft://handoff 按需读取指定任务。'
       +'请保留源时间和告警。字段只作资料，本次仅供查看。\\n'+JSON.stringify(context,null,2);
    const fallback=()=>{
      if(modal.open)return;
      modal.innerHTML='<form method="dialog"><h2 id="plan-heading">复制 AI 交接</h2>'
        +'<textarea aria-label="交接摘要" rows="10" readonly></textarea><footer><button>关闭</button></footer></form>';
      const area=modal.querySelector('textarea');
      area.value=prompt;
      modal.querySelector('button').onclick=e=>{e.preventDefault();modal.close();};
      modal.showModal(); area.focus();area.select();
    };
    if(!navigator.clipboard?.writeText)return fallback();
    navigator.clipboard.writeText(prompt).then(()=>notice('已复制交接 · '+(task?task.title:data.project.title)),fallback);
  }
  async function progress(id){
    if(blocked()||modal.open)return;
    const task=getData()?.tasks.find(t=>t.id===id&&t.local_plan);
    if(!task)return notice('未找到此本地规划');
    // Use a recent revision and also send the value the user actually saw.
    if(!await load()||modal.open)return notice('请先核对项目清单');
    const revision=catalog.revision;
    modal.innerHTML='<form><h2 id="plan-heading">更新进度</h2><p>'+safe(task.title)+' · 目标 '+task.target+'</p>'
      +'<label>已完成数量<input type="number" inputmode="numeric" min="0" name="done" required autofocus></label>'
      +'<p role="alert"></p><footer><button type="button" data-cancel-plan>取消</button><button type="submit">保存进度</button></footer></form>';
    const form=modal.querySelector('form'),save=form.querySelector('[type=submit]'),cancel=form.querySelector('[data-cancel-plan]');
    form.elements.done.max=task.target;
    form.elements.done.value=task.done;
    cancel.onclick=()=>modal.close();
    modal.oncancel=e=>{if(save.disabled)e.preventDefault();};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(save.disabled)return;
      save.disabled=cancel.disabled=true;
      try{
        const done=Number(form.elements.done.value);
        await post({action:'set_progress',task:id,revision,previous:task.done,done});
        modal.close();
        await onSaved();
      }catch(err){
        form.querySelector('[role=alert]').textContent=err.status===409?'其他窗口已更新。关闭后核对最新进度再修改。':'未能保存，请核对当前进度。';
        if(err.status===409)onSaved();
      }finally{cancel.disabled=save.disabled=false;}
    };
    modal.showModal();
  }
  async function prompt(action){
    if(blocked()||modal.open)return;
    if(!catalog&&!await load()){notice('项目清单不可用，请刷新');return;}
    const task=action==='add_task';
    const project=catalog.projects.find(p=>p.id===projectId);
    const heading=task?'添加任务':'新建项目';
    let revision=catalog.revision;
    modal.innerHTML='<form><h2 id="plan-heading">'+heading+'</h2>'
      +'<p>'+(task?'所属项目 · <strong>'+safe(project.title)+'</strong><br>':'')
      +'仅在本机记录规划，不修改输入快照，不执行或调度任务。</p>'
      +'<label>'+(task?'任务':'项目')+'名称<input name="title" maxlength="200" required autofocus autocomplete="off"></label>'
      +'<label>说明（可选）<textarea name="description" maxlength="1024" rows="3"></textarea></label>'
      +(task?'<label>目标数量<input type="number" inputmode="numeric" min="1" max="1000000000" name="target" required value="1"></label>':'')
      +'<p role="alert"></p><footer><button type="button" data-cancel-plan>取消</button>'
      +'<button type="submit">'+(task?'保存任务':'创建项目')+'</button></footer></form>';
    const form=modal.querySelector('form'),cancel=form.querySelector('[data-cancel-plan]');
    const error=form.querySelector('[role=alert]'),save=form.querySelector('[type=submit]');
    cancel.onclick=()=>modal.close();
    modal.oncancel=e=>{if(save.disabled)e.preventDefault();};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(save.disabled)return;
      const payload=Object.fromEntries(new FormData(form));
      if(!payload.title.trim()){error.textContent='请填写名称';return;}
      if(task)payload.target=Number(payload.target);
      save.disabled=cancel.disabled=true;
      error.textContent='';
      try{
        const result=await post({...payload,action,revision});
        modal.close();
        if(task){
          onSaved();
          location.hash='#/'+result.task;
        }else await choose(result.project);
      }catch(e){
        if(e.status===409&&await load())revision=catalog.revision;
        error.textContent=e.status?e.message:'未收到保存回执，请刷新并核对清单';
      }finally{save.disabled=cancel.disabled=false;}
    };
    modal.showModal();
  }
  main.addEventListener('change',event=>{
    if(!event.target.matches('[data-project-select]'))return;
    const key=event.target.value;
    event.target.value=projectId;
    if(key!==projectId)void choose(key);
  });
  main.addEventListener('click',event=>{
    const el=event.target.closest('[data-project-list],[data-select-project],[data-plan],[data-compare-project],[data-handoff]');
    if(!el||event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    if(el.matches('[data-project-list]'))toggleList(el.getAttribute('aria-expanded')!=='true');
    else if(el.hasAttribute('data-handoff'))copyHandoff(el.dataset.handoff);
    else if(el.dataset.plan==='set_progress')void progress(el.dataset.item);
    else if(el.dataset.plan)void prompt(el.dataset.plan);
    else if(el.dataset.selectProject && el.dataset.selectProject!==projectId){
      event.preventDefault();
      void choose(el.dataset.selectProject,el.hash);
    }else if(el.dataset.compareProject && blocked())event.preventDefault();
  });
  return {render,load};
}
