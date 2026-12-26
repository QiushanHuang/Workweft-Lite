import {request as scopedRequest, scopedKey} from './scope.js';
import {safe, shortDate, href, deviceHref} from './format.js';

import {openGallery, templates, spans, charts, bindings} from './gallery.js';
import {renderChart, bindCharts, rememberChart, restoreChart} from './board-charts.js';

const endpoint = '/api/v1/observer';
const kinds = {
  comparison:['任务完成率对比','#/'],distribution:['项目覆盖分布','#projects'],
  resources:['设备 CPU 负载','#devices'],trend:['任务进度趋势','#/'],
  projects: ['项目覆盖', ''], research: ['研究与证据', '#research'],
  tasks: ['任务进度', '#/'], devices: ['设备与连接', '#devices'],
  agents: ['Agent 观察', '#agents/observer'], brief: ['项目简报', '#agents/observer/brief'],
};
const maxCards = 18;
const chartBoard = {id:'@charts',title:'图表总览',cards:templates[0][2].map(([kind,width])=>({
  id:kind,kind,width,title:kinds[kind][0],source:''}))};
const states = {active:'进行中',waiting:'等待',idle:'空闲',done:'已完成',blocked:'阻塞',failed:'执行失败'};

function statusText(source) {
  if (source.paused) return '已暂停';
  if (source.error) return source.error;
  const stamp = Date.parse(source.updated_at);
  const warning = !Number.isFinite(stamp) ? '时间待核 · ' : Date.now()-stamp > 86400000 ? '历史记录 · ' : '';
  const origin = {mcp:'上报',codex:'会话',topology:'拓扑'}[source.kind];
  return warning + (origin ? origin + ' · ' : '') + (states[source.status] || source.status || '未核实');
}
const makeId = () => crypto.randomUUID();
const makeCard = (kind, width = 1) => ({id:makeId(), kind, width, title:kinds[kind][0], source:''});
const button = (name, text, attr = '') => '<button type="button" data-b-action="' + name + '" ' + attr + '>' + text + '</button>';
const option = (id, text, current) => '<option value="' + safe(id) + '"' + (id === current ? ' selected' : '') + '>' + safe(text) + '</option>';
const anchor = (url, text) => '<a class="action-link" href="' + safe(url) + '">' + safe(text) + '</a>';
const input = (key, label, text) => '<input data-b-' + key + ' aria-label="' + safe(label) + '" maxlength="50" required value="' + safe(text) + '">';
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const openDrafts = new Map(); // Unsaved edits survive SPA navigation within this window only.

export function moveCard(cards, from, to) {
  if (![from,to].every(i => Number.isInteger(i) && i >= 0 && i < cards.length) || from === to) return;
  cards.splice(to, 0, cards.splice(from, 1)[0]);
}

export function observerCard(card, data) {
  if (card.kind === 'brief') {
    const brief = data.brief;
    if (!brief?.lines?.length) return '<p>暂无简报</p>';
    const insight = !data.ai?.stale && data.insights?.rows?.[0];
    const note = insight ? '<section class="wb-insight"><strong>AI · ' + safe(insight.kind) + '</strong> '
      + safe(insight.text) + ' ' + anchor(kinds.brief[1],'查看依据') + '</section>' : '';
    return note + '<p>' + safe(brief.label || '项目简报') + '</p><ul class="wb-lines">'
      + brief.lines.slice(0,5).map(line => {
        const stamp=line.text.match(/ · (\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2}):\d{2} [+-]\d{4})$/);
        const when=stamp ? '<time title="'+safe(stamp[1])+'">'+stamp[2]+'/'+stamp[3]+' '+stamp[4]+'</time>' : '';
        const content=stamp ? line.text.slice(0,stamp.index) : line.text;
        const label='<strong>'+safe([line.kind,line.source].filter(Boolean).join(' · '))+'</strong>';
        const title=/^#\/[-a-zA-Z0-9%_]+$/.test(line.url||'')?'<a href="'+safe(line.url)+'">'+label+'</a>':label;
        return '<li><div>'+title+when+'</div>'+safe(content)+'</li>';
      }).join('') + '</ul>';
  }
  if (card.kind !== 'agents') return '<p>暂无模块数据</p>';
  const sources = data.sources.filter(s => !card.source || s.id === card.source);
  if (!sources.length && !card.source && data.chatItems?.length) {
    const goals=data.chatItems.filter(i=>i.goal);
    const entries=goals.length?goals:data.chatItems;
    return '<div class="cx-board">'+entries.slice(0,5).map(row=>
      '<a href="#agents/chats?thread='+encodeURIComponent(row.id)+'"><strong>'+safe(row.title)+'</strong><small>'
      +safe(row.goal?.label||'对话')+' · '+shortDate(row.goal?.at||row.updated_at)+'</small></a>').join('')
      +anchor('#agents/chats','查看本项目对话')+'</div>';
  }
  if (!sources.length) return '<p>' + (card.source ? '绑定的来源已不可用' : '尚未选择观察来源')
    + '</p>' + anchor('#agents/chats','查看本项目对话');
  return sources.slice(0,card.source ? 1 : 5).map(s =>
    '<section class="wb-source"><strong>' + safe(s.title || s.id) + '</strong><p>'
    + safe(statusText(s)) + ' · <time>' + shortDate(s.updated_at) + '</time></p>'
    + (s.paused || s.error ? '' : '<p>' + safe(s.summary || s.goal || s.role || '暂无摘要') + '</p>') + '</section>').join('')
    + (sources.length > 5 ? anchor('#agents/observer', '全部 ' + sources.length + ' 个来源') : '');
}

const bindingLabels = {
  comparison:['对比任务','全部任务'],trend:['趋势任务来源','查看时可切换'],resources:['负载设备','全部计算主机'],
  agents:['观察来源','全部已选来源'],tasks:['绑定任务','全部任务'],devices:['绑定设备','全部设备'],
};

function detailLink(card) {
  if (card.source && bindings[card.kind] === 'tasks') return href(card.source);
  if (card.source && bindings[card.kind] === 'devices') return deviceHref(card.source);
  return kinds[card.kind][1];
}

function homeCard(card,source,data) {
  if(card.kind==='tasks' && Array.isArray(data.tasks)){
    const allowed=new Set(data.tasks.map(t=>href(t.id)));
    const allowedRows=[...source.querySelectorAll('a[href]')].filter(a=>allowed.has(a.getAttribute('href')));
    const warning=source.querySelector('.source-warning')?.outerHTML||'';
    const empty='<p>'+safe(source.querySelector('[role="status"]')?.textContent||'暂无本项目任务')+'</p>';
    if(!card.source)return warning+(allowedRows.map(a=>a.outerHTML).join('')||empty);
    if(!allowed.has(href(card.source)))return '<p>绑定的任务暂无记录</p>';
  }
  if (!card.source || !['tasks','devices'].includes(card.kind)) return source.innerHTML;
  const link = detailLink(card);
  const row = [...source.querySelectorAll('a[href]')].find(el => el.getAttribute('href') === link);
  // Keep acquisition warnings alongside the bound record. Never substitute unrelated entries.
  const warning = source.querySelector('.source-warning')?.outerHTML || '';
  const status = source.querySelector('[role="status"]');
  return warning + (row?.outerHTML || '<p>' + safe(card.source) + ' · '
    + safe(status?.textContent || '当前快照没有这条记录') + '</p>');
}

function sourceChoices(card,data) {
  const options=data[bindings[card.kind]]||[];
  const sources=card.kind==='resources'?options.filter(d=>!d.cluster):options;
  return option('', bindingLabels[card.kind][1], card.source)
    + (card.source && !sources.some(s => s.id === card.source) ? option(card.source,'原来源不可用',card.source) : '')
    + sources.map(s => option(s.id,s.title || s.id,card.source)).join('');
}

function cardControls(card, index, count, data) {
  const act = (id, text, label, disabled) => {
    const name = safe(label + ' · ' + (card.title || kinds[card.kind][0]));
    return button(id,text,'title="' + name + '" aria-label="' + name + '"' + (disabled ? ' disabled' : ''));
  };
  const label = bindingLabels[card.kind]?.[0];
  const binding = label ? '<select data-b-source="' + card.kind + '" aria-label="' + label + '">'
    + sourceChoices(card,data) + '</select>' : '';
  return '<div class="wb-controls"><span draggable="true" title="拖动排序" aria-hidden="true">⠿</span>'
    + input('title','卡片标题 · ' + kinds[card.kind][0],card.title)
    + '<select data-b-width aria-label="卡片宽度">' + [1,2,3].map(w => option(w,['一列','两列','整行'][w-1],card.width)).join('') + '</select>'
    + '<span class="wb-actions">' + act('up','↑','前移',!index) + act('down','↓','后移',index === count-1)
    + act('duplicate','复制','复制卡片',count >= maxCards) + act('remove','移除','移除卡片',count === 1) + '</span>'
    + binding + '</div>';
}

function cardFrame(card,index,draft,data,span,mid) {
  const [label] = kinds[card.kind];
  const url = detailLink(card);
  return '<section class="ww-card" data-b-index="' + index + '" data-card-id="'+safe(card.id)+'" style="--span:'+span+';--mid:'+mid+'" data-b-size="' + card.width + '">'
    + (draft ? cardControls(card,index,draft.cards.length,data) :
      '<header><h2>' + safe(card.title) + '</h2>'
      + (card.kind === 'devices' ? '<time></time>' : '')
      + (url ? '<a href="' + url + '" aria-label="查看' + safe(label) + '">查看 →</a>' : '')
      + '</header>')
    + '<div data-b-body="' + card.kind + '"></div></section>';
}

export function mountBoards(host,{project,scope}) {
  const original = scope.querySelector('.ww-board');
  const singleKey = scopedKey('workweft.board.') + project;
  const key = window.wwPane ? singleKey + ':pane:' + location.search : singleKey;
  const controller = new AbortController();
  const {signal} = controller;
  let data, current = '', loading = 0, busy = false, pendingSync = false, dragIndex = -1;
  let edit = openDrafts.get(project), remove = false, error = '';
  const selected = () => current===chartBoard.id?chartBoard:data?.boards.find(b => b.id === current);
  const find = (selector, root = host) => root.querySelector(selector);
  const active = () => !signal.aborted && host.isConnected;
  try { current = sessionStorage.getItem(key) ?? sessionStorage.getItem(singleKey) ?? ''; } catch {}
  host.classList.add('wb');
  host.innerHTML = '<div class="wb-toolbar"></div><div class="wb-notice" role="status"></div><div class="wb-grid"></div><dialog class="wb-gallery" aria-labelledby="wg-title"></dialog>';
  const bar = find('.wb-toolbar'), notice = find('.wb-notice'), grid = find('.wb-grid');
  const gallery=find('dialog');
  bindCharts(grid,signal);
  const lastHTML=new WeakMap();
  let chatItems=[];
  host.addEventListener('ww-chat-index',event=>{
    chatItems=event.detail;
    if(data&&active())fill();
  },{signal});
  const readouts=new Map();
  const stateKey=(board,card)=>JSON.stringify([board.id,card.id,card.source]);
  function retainTrend(body){
    const state=rememberChart(body);
    if(state && body.dataset.readout)readouts.set(body.dataset.readout,state);
  }
  function chartData() {
    const projectNode=find('[data-coverage]',original);
    const coverage=projectNode ? JSON.parse(projectNode.dataset.coverage) : null;
    return {...data,coverage,chatItems,reportName:find('.ww-research h3',original)?.textContent,
      reportCount:find('.ww-research p',original)?.textContent};
  }
  function browse(mode) {
    openGallery({dialog:gallery,mode,data:{...chartData(),boards:[chartBoard,...data.boards]},original,kinds,current,
      choose:(action,item)=>{
        if(action==='new')return browse('create');
        if(action==='switch'){
          if(item.id && item.id!==chartBoard.id&&!data.boards.some(b=>b.id===item.id)){
            report('此看板已在另一窗口移除。');return;
          }
          remember(item.id);
          render('当前看板 · '+item.title);
          focus('[data-b-picker]');
        } else if(action==='create'){
          begin({id:makeId(),title:freshTitle(item.id==='blank'?'我的看板':item.title+' · 副本'),
            cards:item.cards.map(c=>makeCard(c.kind,c.width))});
        } else if(edit && edit.draft.cards.length<maxCards){
          const cards=edit.draft.cards;
          cards.push(makeCard(item.id,item.id==='trend'?2:1));
          render();
          const node=find('[data-b-index="'+(cards.length-1)+'"] [data-b-title]');
          node.focus({preventScroll:true});
          node.scrollIntoView({block:'nearest'});
        }
      }});
  }
  const focus = selector => find(selector)?.focus({preventScroll:true});
  const report = message => { notice.textContent = message; };
  const remember = id => {
    current = id;
    try { sessionStorage.setItem(key, current); } catch {}
  };

  // Reuse the home view's already-rendered, read-only data. No second telemetry poller.
  function fill() {
    const board = edit?.draft || selected();
    if (!board) return;
    const snapshot=chartData();
    for (const body of grid.querySelectorAll('[data-b-body]')) {
      const card = board.cards[body.parentElement.dataset.bIndex];
      const kind = card.kind;
      const source = find('[data-home-' + kind + ']', original);
      if(kind==='trend'){
        retainTrend(body);
        body.dataset.readout=stateKey(board,card);
      }
      const state=kind==='trend'?readouts.get(body.dataset.readout):null;
      const markup = charts.includes(kind)?renderChart(card,snapshot,{selectedId:state?.id}):
        source ? homeCard(card,source,data) : observerCard(card,snapshot);
      if (kind === 'devices' && source && (!edit || edit.preview)) {
        const time = find('header time',body.parentElement);
        const stamp = find('header time',source.parentElement)?.textContent || '';
        if (time.textContent !== stamp) time.textContent = stamp;
      }
      if (markup === lastHTML.get(body)) continue;
      lastHTML.set(body,markup);
      const href = body.contains(document.activeElement) && document.activeElement.getAttribute('href');
      const focusKey=['[data-wc-source]','[data-wc-points]'].find(q=>body.querySelector(q)===document.activeElement);
      body.innerHTML = markup;
      if(state)restoreChart(body,state);
      if(focusKey)body.querySelector(focusKey)?.focus({preventScroll:true});
      if (href) [...body.querySelectorAll('a')].find(a => a.getAttribute('href') === href)?.focus({preventScroll:true});
    }
  }

  function toolbar() {
    if (!edit) return button('switch',safe(selected()?.title||'默认看板')+'  ▾',
      'data-b-picker value="'+safe(current)+'" aria-haspopup="dialog" aria-label="切换看板 · '+safe(selected()?.title||'默认看板')+'"')
      + (current===chartBoard.id ? button('home','返回默认看板') : button('charts','图表总览'))
      + (current ? button('edit',current===chartBoard.id?'以此新建':'编辑看板') : '')
      + button('create','＋ 新建看板','class="wb-primary" aria-haspopup="dialog"')
      + button('describe','描述布局')
      + (data.proposal ? button('proposal','预览提案','class="wb-primary"') : '')
      + '<span class="wb-links">' + anchor('#agents/chats','项目对话') + anchor('#agents/observer','Agent 观察') + anchor('#agents/observer/brief','项目简报') + '</span>';
    const draft = edit.draft;
    const existing = data.boards.find(b => b.id === draft.id);
    const canAdd = draft.cards.length < maxCards;
    if(edit.preview)return '<strong>'+safe(draft.title)+'</strong><span class="wb-links">'
      +button('inspect','继续编辑')+button('save','确认保存','class="wb-primary"'+(edit.conflict?' disabled':''))+'</span>';
    return input('name','看板名称',draft.title)
      + button('add',canAdd?'＋ 添加模块':'已达 18 张','data-b-add aria-haspopup="dialog"'+(canAdd?'':' disabled'))
      + button('inspect','预览',''+(draft.cards.length?'':'disabled'))
      + button('describe','描述布局','aria-expanded="' + edit.describe + '"')
      + (existing && !edit.proposal ? button('copy','另存为副本') + button('delete','删除看板','class="wb-danger"') : '')
      + '<span class="wb-links">' + button('cancel','取消') + button('save',edit.proposal || edit.undo ? '确认保存' : '保存看板',
        'class="wb-primary"' + (edit.conflict || remove || !draft.cards.length ? ' disabled' : '')) + '</span>'
      + (edit.proposal ? '<div class="wb-row">MCP 提案 · ' + (existing ? '保存将更新「' + safe(existing.title) + '」' : '保存为新看板')
        + button('dismiss','忽略提案') + '</div>' :
        data.proposal?.id === draft.id ? '<div class="wb-row">这块看板有一份待处理提案。保存当前排版将忽略该提案。</div>' : '')
      + (edit.describe ? '<div class="wb-row"><input data-b-prompt aria-label="描述看板布局" maxlength="240" placeholder="例如：简报置顶并占整行，添加 Agent，隐藏设备" value="'
        + safe(edit.prompt) + '">' + button('preview','生成预览') + (edit.undo ? button('undo','撤回预览') : '') + '</div>' : '')
      + (remove ? '<div class="wb-row">删除「' + safe(existing?.title) + '」？保留所有来源和项目数据。'
        + button('keep','保留') + button('confirm','确认删除','class="wb-danger"') + '</div>' : '');
  }

  function conflict() {
    remove = false;
    edit.conflict = true;
    notice.innerHTML = '当前看板或提案已更新。你的编辑仍保留在此窗口。' + button('reload','放弃编辑并重载') + button('copy','保留为副本');
    find('[data-b-action="save"]').disabled = true;
  }

  function render(message = '') {
    if (!data) {
      original.hidden = false;
      bar.innerHTML = anchor('#agents/observer','Agent 观察') + button('retry','重试看板');
      report(message);
      return;
    }
    const board = edit?.draft || selected();
    const animate=matchMedia('(prefers-reduced-motion:no-preference)').matches && document.documentElement.dataset.motion!=='off';
    const old=new Map(animate?[...grid.children].map(el=>[el.dataset.cardId,el.getBoundingClientRect()]):[]);
    original.hidden = !!board;
    host.toggleAttribute('data-editing',Boolean(edit&&!edit.preview));
    bar.innerHTML = toolbar();
    const widths=spans(board?.cards||[]), middle=spans(board?.cards||[],2);
    grid.querySelectorAll('[data-readout]').forEach(retainTrend);
    grid.innerHTML = board ? board.cards.map((card,i) =>
      cardFrame(card,i,edit?.preview?null:edit?.draft,data,widths[i],middle[i])).join('') : '';
    if(board&&!board.cards.length)grid.innerHTML='<div class="wb-empty"><h2>选择第一张卡片</h2>'
      +button('add','浏览图表与信息模块','class="wb-primary"')+'</div>';
    fill();
    const frames=animate?[...grid.children].map(el=>[el,old.get(el.dataset.cardId),el.getBoundingClientRect()]):[];
    for(const [el,from,to] of frames){
      const frame=from?{transform:'translate('+(from.x-to.x)+'px,'+(from.y-to.y)+'px)'}:{opacity:.55,transform:'translateY(5px)'};
      if(!from||from.x!==to.x||from.y!==to.y) el.animate([frame,{opacity:1,transform:'none'}],
        {duration:from?250:180,easing:'cubic-bezier(.2,.75,.2,1)'});
    }
    if (edit?.conflict) conflict();
    else report(message || error);
  }

  function close(message) {
    edit = undefined;
    remove = false;
    openDrafts.delete(project);
    document.documentElement.toggleAttribute('data-board-draft',openDrafts.size>0);
    render(message);
    focus('[data-b-picker]');
  }

  function freshTitle(base = '我的看板') {
    const titles = new Set(data.boards.map(b => b.title));
    let name = base;
    for (let i=2; titles.has(name); i++) name = base.slice(0,46) + ' ' + i;
    return name;
  }

  function begin(draft,describe = false,proposal = false) {
    if(draft.id===chartBoard.id)draft={...draft,id:makeId(),title:freshTitle('图表总览 · 副本')};
    edit = {draft:structuredClone(draft),describe,proposal,prompt:'',revision:data.revision};
    openDrafts.set(project,edit);
    document.documentElement.toggleAttribute('data-board-draft',true);
    remove = false;
    render();
    focus(describe ? '[data-b-prompt]' : '[data-b-name]');
  }

  async function request(body) {
    const response = await scopedRequest(endpoint + (body ? '' : '?project=' + encodeURIComponent(project)+'&charts=1'), {
      ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project,...body})} : {}),
      signal:typeof AbortSignal.any==='function'?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000), cache:'no-store',
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw Object.assign(new Error(result?.error || '看板服务暂不可用'),{status:response.status});
    return result;
  }

  async function refresh(conflictCheck = false) {
    if (!active()) return;
    if (busy) { pendingSync = true; return; }
    const version = ++loading;
    try {
      const next = await request();
      if (!active() || version !== loading) return;
      const previous = data;
      data = next;
      error = '';
      if (!selected()) remember('');
      if (!edit) {
        if (equal(previous?.boards,data.boards) && equal(previous?.proposal,data.proposal)) {
          fill();
          if (notice.textContent.includes('看板暂未连接')) report('已重新连接');
        }
        else render();
        return;
      }
      // Never replace the active editor on a background refresh.
      const lookup = value => value?.boards.find(b => b.id === edit.draft.id);
      if (edit.revision !== data.revision) {
        const proposalChanged = [previous?.proposal?.id,data.proposal?.id].includes(edit.draft.id)
          && !equal(previous?.proposal,data.proposal);
        if (!previous || !equal(lookup(previous),lookup(data)) || proposalChanged) edit.conflict = true;
        else edit.revision = data.revision;
      }
      if (conflictCheck === true && !edit.conflict) report('工作区已更新，当前看板的编辑已保留，请重试。');
      if (!previous) render();
      else {
        // Update source choices even while editing. Never rebind a removed source to all.
        for (const el of grid.querySelectorAll('[data-b-source]')) {
          const card = edit.draft.cards[indexOf(el)];
          const next = sourceChoices(card,data);
          if (next !== el.innerHTML) el.innerHTML = next;
        }
        fill();
        if (edit.conflict) conflict();
      }
    } catch {
      if (!active() || version !== loading) return;
      error = '看板暂未连接。' + (data ? '保留上次读数。' : '已显示默认看板。');
      if (!data) render(error);
      else if (!edit?.conflict) report(error);
    }
  }

  async function submit(action,details) {
    if (busy) return;
    busy = true;
    let conflictCheck = false;
    loading++;
    bar.inert = grid.inert = true;
    report(action === 'preview_board' ? '生成预览…' : '保存中…');
    try {
      const reply = await request({action,revision:edit.revision,...details});
      if (!active()) return;
      if (action === 'preview_board') {
        edit.undo = edit.draft;
        edit.draft = {...reply.board,id:edit.draft.id,title:edit.draft.title};
        render('预览已生成，确认保存后生效。');
      } else {
        const previousHistory=new Map(data.tasks?.map(t=>[t.id,t])||[]);
        for(const t of reply.tasks||[]){
          const old=previousHistory.get(t.id);
          if(old&&old.target===t.target)t.history=old.history;
        }
        data = reply;
        error = '';
        if (action === 'save_board') remember(edit.draft.id);
        if (!selected()) remember('');
        close(action === 'save_board' ? '看板已保存' : action === 'delete_board' ? '看板已删除' : '已忽略提案');
      }
    } catch (e) {
      if (!active()) return;
      if (e.status === 409) {
        report('正在核对最新排版…');
        conflictCheck = true;
        pendingSync = true;
      } else report(e.status ? e.message : '连接中断，请核对版本后重试。');
    } finally {
      bar.inert = grid.inert = busy = false;
      if (active()) focus(edit ? '[data-b-action="save"]:not(:disabled)' : '[data-b-picker]');
      if (pendingSync) { pendingSync = false; void refresh(conflictCheck); }
    }
  }

  const indexOf = el => Number(el.closest('[data-b-index]')?.dataset.bIndex);
  function changeOrder(from,to) {
    moveCard(edit.draft.cards,from,to);
    render('已移到第 ' + (to + 1) + ' 位');
    focus('[data-b-index="' + to + '"] [data-b-action="' + (to ? 'up':'down') + '"]');
  }

  host.addEventListener('input',({target}) => {
    if (!edit) return;
    if (target.matches('[data-b-name]')) edit.draft.title = target.value;
    if (target.matches('[data-b-title]')) edit.draft.cards[indexOf(target)].title = target.value;
    if (target.matches('[data-b-prompt]')) edit.prompt = target.value;
  },{signal});
  host.addEventListener('keydown',event => {
    if (event.target.matches('[data-b-prompt]') && !event.isComposing && event.key === 'Enter') {
      event.preventDefault();
      find('[data-b-action="preview"]').click();
    }
  },{signal});
  host.addEventListener('change',({target}) => {
    if (!edit) return;
    const cards = edit.draft.cards;
    if (target.matches('[data-b-width]')) {
      const i=indexOf(target);
      cards[i].width = Number(target.value);
      render();
      focus('[data-b-index="'+i+'"] [data-b-width]');
    } else if (target.matches('[data-b-source]')) {
      cards[indexOf(target)].source = target.value;
      fill();
    }
  },{signal});
  host.addEventListener('click',({target}) => {
    const action = target.closest('[data-b-action]')?.dataset.bAction;
    if (!action || busy || gallery.open) return;
    if (action === 'retry') return void refresh();
    if(['create','switch','add'].includes(action))return browse(action);
    if(action==='charts'||action==='home'){
      remember(action==='charts'?chartBoard.id:'');render();focus('[data-b-picker]');return;
    }
    if (action === 'proposal') return begin(data.proposal,false,true);
    if (action === 'edit') return begin(selected());
    if (action === 'describe') {
      if (!edit) {
        const visible = [...original.querySelectorAll('[data-ww-item]:not([data-ww-hidden])')];
        const cards = visible.map(el => makeCard(el.dataset.wwItem, el.hasAttribute('data-ww-wide') ? 3 : 1));
        return begin(selected() || {id:makeId(),title:freshTitle(),cards},true);
      }
      edit.describe = !edit.describe;
      render();
      focus(edit.describe ? '[data-b-prompt]' : '[data-b-action="describe"]');
      return;
    }
    if (!edit) return;
    const {draft} = edit, {cards} = draft;
    if (action === 'inspect'||(action==='save'&&edit.preview)){
      const blank=!draft.title.trim()||cards.some(c=>!c.title.trim());
      if(blank||!cards.length){report('请补齐名称并至少添加一张卡片。');return;}
      if(action==='inspect'){edit.preview=!edit.preview;render();focus('[data-b-action="inspect"]');return;}
    }
    if (action === 'cancel') return close();
    if (action === 'reload') { close(); return void refresh(); }
    if (action === 'copy') return begin({...draft,id:makeId(),title:freshTitle(draft.title.slice(0,45) + ' · 副本')});
    if (edit.conflict) { conflict(); return; }
    if (action === 'delete' || action === 'keep') {
      remove = action === 'delete';
      render();
      focus(remove ? '[data-b-action="keep"]' : '[data-b-action="delete"]');
      return;
    }
    if (action === 'confirm' && remove) return void submit('delete_board',{id:draft.id});
    if (action === 'dismiss') return void submit('dismiss_proposal',{});
    if (action === 'undo') {
      edit.draft = edit.undo;
      edit.undo = null;
      render();
      focus('[data-b-prompt]');
      return;
    }
    if (action === 'save' || action === 'preview') {
      if(!cards.length&&action==='save'){report('请先添加一张卡片。');return;}
      const blank = [...host.querySelectorAll('input[required]')].find(el => !el.value.trim());
      if (blank) { report('请填写看板和卡片标题。'); blank.focus(); return; }
      if (action === 'save') return void submit('save_board',{board:draft});
      if (!edit.prompt.trim()) { report('请描述想要的模块与排版。'); focus('[data-b-prompt]'); return; }
      return void submit('preview_board',{prompt:edit.prompt.trim(),base:cards.length?draft:null});
    }
    const i = indexOf(target);
    if (action === 'up' || action === 'down') return changeOrder(i,i + (action === 'up' ? -1 : 1));
    if (action === 'duplicate' && cards.length < maxCards) cards.splice(i+1,0,{...cards[i],id:makeId()});
    if (action === 'remove' && cards.length > 1) cards.splice(i,1);
    render();
    focus('[data-b-index="' + Math.min(cards.length-1,i + (action === 'duplicate' ? 1 : 0)) + '"] input');
  },{signal});
  grid.addEventListener('dragstart',e => {
    if (!edit || !e.target.matches('[draggable]')) return;
    dragIndex = indexOf(e.target);
    e.dataTransfer.setData('text/plain',String(dragIndex));
    e.dataTransfer.effectAllowed = 'move';
  },{signal});
  grid.addEventListener('dragover',e => {
    const target = e.target.closest('[data-b-index]');
    if (dragIndex < 0 || !target) return;
    e.preventDefault();
    target.classList.add('wb-drop');
  },{signal});
  grid.addEventListener('dragleave',e => e.target.closest('[data-b-index]')?.classList.remove('wb-drop'),{signal});
  grid.addEventListener('drop',e => {
    if (dragIndex < 0 || !e.target.closest('[data-b-index]')) return;
    e.preventDefault();
    changeOrder(dragIndex,indexOf(e.target));
    dragIndex = -1;
  },{signal});
  grid.addEventListener('dragend',() => {
    dragIndex = -1;
    grid.querySelectorAll('.wb-drop').forEach(el => el.classList.remove('wb-drop'));
  },{signal});

  const mutations = new MutationObserver(() => { if (data && active()) fill(); });
  mutations.observe(original,{childList:true,subtree:true});
  let lastTasks;
  const signalNotice=document.createElement('div');
  signalNotice.className='wb-network';
  signalNotice.setAttribute('role','status');
  notice.after(signalNotice);
  original.addEventListener('wb-telemetry',({detail})=>{
    signalNotice.textContent=!detail||detail.collection_error?'采集暂不可用，图表保留上次观测。':'';
    if(!detail)return;
    const nextTasks=JSON.stringify([detail.tasks.map(t=>[t.id,t.title,t.observed_at,t.done,t.target,t.quality]),
      detail.devices.map(d=>[d.id,d.title,d.kind])]);
    const changed=lastTasks!==undefined && lastTasks!==nextTasks;
    lastTasks=nextTasks;
    if(!data)return;
    const match=new Map(detail.devices.map(d=>[d.id,d.telemetry]));
    for(const d of data.devices||[]){
      const latest=match.get(d.id);
      d.cpu=!d.cluster && latest?.observation?.quality==='fresh'?latest.cpu_percent:null;
      d.observed_at=latest?.observation?.observed_at;
    }
    if(changed) void refresh();
    else fill();
  },{signal});
  window.addEventListener('observer-change',() => void refresh(),{signal});
  void refresh();
  return () => {
    gallery.close();
    controller.abort();
    mutations.disconnect();
    original.hidden = false;
  };
}
