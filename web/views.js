import {safe, fmt, shortDate, href, deviceHref, pct, percent, matrixLegendRow, progressFillAttributes, signalBadge} from './format.js';
import {scrollRegion} from './navigation.js';
import {renderChart} from './board-charts.js';

export const action = (url, title) => `<a class="action-link" href="${safe(url)}">${safe(title)}</a>`;
export const empty = title => `<p class="empty-state">${safe(title)}</p>`;
const signals = [
  {tone:'running', mark:'R', title:'运行'},
  {tone:'queued', mark:'Q', title:'排队'},
  {tone:'failed', mark:'F', title:'失败'},
];
const linkTask = task => action(href(task.id), task.title);
const title = (label, actions='') => `<header class="hero lite-head"><h1>${safe(label)}</h1><div>${actions}</div></header>`;

export function projectPage(data, list) {
  const p = data.project;
  const tabs = action('#projects/'+p.id,list?'项目详情':'项目概览') + action('#projects/'+p.id+'/data','数据清单');
  const intro = title(p.title,tabs+'<button type="button" data-handoff>复制 AI 交接</button><button type="button" data-plan="add_task">添加任务</button>');
  if (list) {
    return intro + data.tasks.map(task=>`<section class="detail-panel"><header class="section-head">
      <h2>${safe(task.title)}</h2>${action(href(task.id),'打开任务')}</header>
      <div class="table-scroll"${scrollRegion(task.title,task.id)}><table class="data-table">
      <thead><tr><th>分组</th><th>条目</th><th>完成</th><th>运行</th><th>排队</th><th>失败</th></tr></thead>
      <tbody>${task.groups.map(g=>g.items.map(i=>`<tr><td>${safe(g.title)}</td>
        <td><a class="text-link" href="${href(task.id,i.id)}">${safe(i.title)}</a></td>
        ${[i.done+'/'+i.target,i.running,i.queued,i.failed].map(k=>'<td>'+k+'</td>').join('')}</tr>`).join('')).join('')}
      </tbody></table></div></section>`).join('') + (data.tasks.length?'':empty('暂无条目'));
  }
  return `<section class="project-page">${intro}
    <p class="lite-summary">${safe(p.description||p.category||'')}</p>
    <div class="ww-project-links lite-links">${action('#/','任务总览')}${action('#research','研究与证据')}
      ${action('#library','资料库')}${action('#agents/chats','项目对话')}${action('#devices','设备与连接')}</div>
    <div class="proj-counts lite-cards">${data.tasks.map(t=>taskCard(t)).join('')||empty('暂无任务')}</div></section>`;
}

function taskCard(task) {
  return `<a class="lite-task" href="${href(task.id)}"><strong>${task.local_plan?'本地规划 · ':''}${safe(task.title)}</strong>
    <span>${fmt(task.done)} / ${fmt(task.target)}</span><span class="ww-meter"><i style="width:${percent(task.done,task.target)}%"></i></span>
    <time>${shortDate(task.observed_at)}</time></a>`;
}

export function historyPage(data) {
  const archived = data.tasks.filter(t=>t.archived);
  return `<section id="task-history-page">${title('历史任务',action('#/','当前任务'))}
    <label class="th-filters">筛选 <input type="search" data-filter-list=".th-list" placeholder="任务名称"></label>
    <div class="th-result-count" role="status">${archived.length} 项</div>
    <div class="th-list lite-cards">${archived.map(taskCard).join('')||empty('当前数据源没有归档任务')}</div></section>`;
}

function renderItem(item, task, list=false) {
  if (!item) return '<span class="cell unknown" aria-label="没有该坐标">—</span>';
  const status=signals.filter(s=>item[s.tone]);
  const name=[item.title];
  name.push(`完成 ${item.done} / ${item.target}`, ...status.map(s=>s.title+' '+item[s.tone]));
  const badges=status.map(s=>signalBadge({...s,amount:item[s.tone]})).join('');
  return `<a class="cell ${item.state}" href="${href(task.id,item.id)}" aria-label="${safe(name.join(' · '))}"
     title="${safe(name.join(' · '))}"${progressFillAttributes(item.done,item.running,item.target)}>
     ${list?'<span>'+safe(item.title)+'</span>':''}
     <strong>${item.target?fmt(item.done)+'/'+fmt(item.target):'—'}</strong>
     ${badges?'<small class="cell-signals">'+badges+'</small>':''}</a>`;
}

function groupView(task,g) {
  const matrix=g.kind==='matrix';
  const header=`<header class="group-head"><h2>${safe(g.title)}</h2><small>${matrix?
    g.rows.length+' × '+g.columns.length:g.items.length+' 项'}</small></header>`;
  if(!matrix) return `<article class="group">${header}<div class="list">${g.items.map(i=>renderItem(i,task,true)).join('')}</div></article>`;
  const items = new Map(g.items.map(i=>[JSON.stringify([i.row,i.column]),i]));
  const key=task.id+'/'+g.id;
  return `<article class="group">${header}<div class="matrix-scroll"${scrollRegion(g.title,key)}>
   <table class="matrix" data-grid="${safe(key)}" aria-describedby="matrix-keys" aria-label="${safe(g.title)}">
   <thead><tr><th>${safe(g.row_label)}＼${safe(g.column_label)}</th>
    ${g.columns.map(c=>`<th scope="col">${safe(c)}</th>`).join('')}</tr></thead>
   <tbody>${g.rows.map(r=>`<tr><th scope="row">${safe(r)}</th>${g.columns.map(c=>
     '<td>'+renderItem(items.get(JSON.stringify([r,c])),task)+'</td>').join('')}</tr>`).join('')}
   </tbody></table></div></article>`;
}

function detail(data, task, id) {
  const group = task.groups.find(g=>g.items.some(i=>i.id===id));
  if(!group)return empty('未找到该条目')+linkTask(task);
  const i=group.items.find(i=>i.id===id);
  const list = i.jobs || [];
  const labels = {running:'运行',queued:'排队',done:'已完成',failed:'失败'};
  return `<header class="hero lite-head" data-note-task="${task.id}">
   <h1>${task.local_plan?'本地规划 · ':''}${safe(i.title)}</h1><div>${action(href(task.id),'返回任务')}<button data-new-task-note>任务便签</button></div></header>
   <p class="lite-summary">${safe(group.title)} · ${fmt(i.done)} / ${fmt(i.target)} · 运行 ${i.running} · 排队 ${i.queued} · 失败 ${i.failed}</p>
   <section class="job-panel detail-panel"><header class="section-head"><h2>作业记录</h2><span>${list.length} 条</span></header>
   ${list.length?`<div class="table-scroll"${scrollRegion('作业记录')}><table class="data-table">
   <thead><tr><th>作业 ID</th><th>设备</th><th>状态</th><th>提交</th><th>启动</th><th>耗时</th><th>阶段</th></tr></thead>
   <tbody>${list.map(j=>`<tr><td>${safe(j.id)}</td><td>${action(deviceHref(j.device),data.devices.find(d=>d.id===j.device)?.title||j.device)}</td>
    <td>${labels[j.status]}</td><td>${shortDate(j.submitted_at)}</td><td>${shortDate(j.started_at)}</td>
    <td>${safe(j.elapsed)}</td><td>${safe(j.phase)}</td></tr>`).join('')}</tbody></table></div>`:empty('快照未附作业明细')}
   ${i.evidence?'<p class="lite-summary">'+safe(i.evidence)+'</p>':''}</section>`;
}

export function taskPage(data,task,id) {
  if(!task)return title('任务总览',action('#history','历史任务')+'<button type="button" data-plan="add_task">添加任务</button>')+empty('暂无当前任务');
  if(id)return detail(data,task,id);
  const tasks=data.tasks.filter(t=>!t.archived);
  const tabs=task.archived?action('#history','历史任务'):tasks.length>1?tasks.map(t=>
    `<a class="action-link" href="${href(t.id)}"${t.id===task.id?' aria-current="page"':''}>${safe(t.title)}</a>`).join(''):'';
  const value=percent(task.done,task.target);
  const detailTitle = (task.archived ? '已归档 · ' : task.local_plan ? '本地规划 · ' : '') + task.title;
  const progress=task.history?.length?`<details class="task-operations" data-persist="history">
      <summary>进度曲线 · ${task.history.length} 条历史采样</summary>
      ${renderChart({kind:'trend',source:task.id},{tasks:[task]})}</details>`:'';
  return `<nav class="lite-links task-switch" aria-label="切换任务">${tabs}</nav>
    <header class="hero lite-head" data-note-task="${task.id}"><h1>${safe(detailTitle)}</h1>
      <div><time>${shortDate(task.observed_at)}</time>
      ${task.local_plan?`<button type="button" data-plan="set_progress" data-item="${task.id}">更新进度</button>`:'<button type="button" data-plan="add_task">添加任务</button>'}
      <button type="button" data-handoff="${task.id}">复制 AI 交接</button><button data-new-task-note>任务便签</button></div></header>
    ${task.local_plan?'<p class="lite-summary">手动记录的进度，不会提交作业。</p>':''}
    ${task.description?'<p class="lite-summary">'+safe(task.description)+'</p>':''}
    <section class="metrics lite-metrics" aria-label="任务进度">
      <div class="lite-done"><span>已完成 <b>${task.target?pct(value):'—'}</b></span>
        <strong>${fmt(task.done)} <small>/ ${fmt(task.target)} ${safe(task.unit_label||'')}</small></strong>
        <span class="ww-meter"><i style="width:${value}%"></i></span></div>
      ${signals.map(s=>`<div class="metric"><span><i class="${s.tone}"></i>${s.title}</span><strong>${fmt(task[s.tone])}</strong></div>`).join('')}
    </section>${progress}
    <div class="matrix-heading matrix-key lite-key"><div><h2>任务分组</h2><span>完成数 / 目标数</span></div>
      ${matrixLegendRow('进度',[{tone:'complete',title:'完成'},{tone:'partial',title:'部分完成'},{tone:'zero',title:'未开始'},...signals])}</div>
    <section class="groups">${task.groups.map(g=>groupView(task,g)).join('') || empty('暂无任务分组')}</section>`;
}

function evidenceLink(q) {
  return q.report_id ? action('#research/report/'+q.report_id, '阅读报告') : '';
}

export function reportsPage(data, route, id, library) {
  const reports=data.reports;
  const report=reports.find(r=>r.id===id) || (!id ? reports[0] : null);
  const questions=route==='questions'||route==='evidence';
  const tabs=`<nav class="lite-links" aria-label="阅读视图"><a class="action-link" href="${library?'#library':'#research'}"
    ${questions?'':'aria-current="page"'}>${library?'报告':'正式报告'}</a>
    <a class="action-link" href="${library?'#library/evidence':'#research/questions'}"
    ${questions?'aria-current="page"':''}>问题与关联</a></nav>`;
  const head=title(library?'资料库':'研究与证据',tabs);
  if(questions) {
    const labels={open:'待验证',partial:'有待检验',done:'已核验'};
    return head+`<div class="lite-cards">${data.questions.map(q=>
      `<article class="lite-question" id="question-${q.id}" tabindex="-1">
        <small>${safe(q.id)} · ${labels[q.status]}</small><h2>${safe(q.title)}</h2><p>${safe(q.answer||'')}</p>
        <footer class="lite-links">${(q.dependencies||[]).map(d=>action('#research/questions/'+d,'关联 '+d)).join('')}
          ${evidenceLink(q)}</footer></article>`).join('')||empty('暂无研究问题')}</div>`;
  }
  if(!report)return head+empty(id?'该报告已不在当前快照中':'本快照没有报告');
  const {readerSize='normal',readerWidth='standard'}=document.documentElement.dataset;
  const url='/api/v1/research/evidence/'+report.fingerprint+'?project='+encodeURIComponent(data.project.id)+'&size='+encodeURIComponent(readerSize)+'&width='+encodeURIComponent(readerWidth);
  const catalog=`<aside class="catalog-aside">
    ${library?'<label class="filters">查找<input type="search" data-filter-list=".catalog-scroll" placeholder="标题或摘要"></label>':''}
    <div class="catalog-scroll">${reports.map(r=>`<a href="#${library?'library':'research'}/report/${r.id}"
      ${r===report?'aria-current="page"':''}><strong>${safe(r.title)}</strong><small>${safe(r.summary||shortDate(r.updated_at))}</small></a>`).join('')}</div></aside>`;
  return head+`<div class="lite-reading lite-library">${catalog}
    <section class="reader"><div class="reader-tools"><time>更新 ${shortDate(report.updated_at)}</time>
    <button type="button" data-focus-reader aria-pressed="false">专注阅读</button></div>
    <div class="research-formal-body"><iframe sandbox="allow-scripts" data-report-id="${safe(report.id)}" title="${safe(report.title)}"
      src="${safe(url)}"></iframe></div></section></div>`;
}
