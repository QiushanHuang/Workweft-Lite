import {request, scopedKey} from './scope.js';
import {viewPaused, onViewActivity, safe, shortDate} from './format.js';

const api = '/api/v1/annotations';
const colors = {yellow:'黄色', mint:'绿色', blue:'蓝色', pink:'粉色'};
const names = {highlight:'高亮', comment:'批注', memo:'全局备忘', task:'任务便签'};
const draftKey = scopedKey('workweft.public.note-draft.v1') + (globalThis.location?.pathname==='/pane/' ? ':pane:' + location.search : '');
const selectors = 'dialog.research-reader[open] iframe, .research-formal-body > iframe, [data-research-topic-frame], .lite-library .reader iframe';

function readingContext(frame) {
  const task = document.querySelector('#main [data-note-task]');
  const title = frame?.title || document.querySelector('.reader-head h2, #main h1')?.textContent || document.title;
  let route = location.hash || '#projects';
  let scope = 'route:' + route;
  if (frame) {
    const url = new URL(frame.src);
    const asset = url.pathname.match(/^\/api\/v1\/research\/evidence\/([a-f0-9]{24})$/);
    if (asset && frame.dataset.reportId) {
      scope = 'asset:report-' + frame.dataset.reportId;
      route = (route.startsWith('#library') ? '#library' : '#research') + '/report/' + frame.dataset.reportId;
    } else if (asset) scope = 'asset:' + asset[1];
  } else if (task) {
    const taskId = task.dataset.noteTask;
    scope = 'task:' + taskId;
    if (route === '#/') route = '#/' + encodeURIComponent(taskId);
  }
  return {title:title.trim().slice(0,512), route, scope};
}

function windowActions() {
  const menu = document.querySelector('#window-actions');
  const button = document.querySelector('#window-open');
  if (!menu.showPopover) {
    menu.hidden = true;
    button.addEventListener('click', () => { menu.hidden = !menu.hidden; });
    document.addEventListener('click', e => {
      if (!menu.contains(e.target) && !button.contains(e.target)) menu.hidden = true;
    });
  }
  menu.addEventListener('click', event => {
    const action = event.target.closest('[data-open-as]')?.dataset.openAs;
    if (!action) return;
    if (menu.hidePopover) menu.hidePopover();
    else menu.hidden = true;
    const bridge = window.webkit?.messageHandlers?.workweft;
    if (bridge) bridge.postMessage({action,href:location.href});
    else if (action === 'window' || action === 'tab') {
      window.open(location.href,'_blank',action === 'window' ? 'popup,noopener,width=1280,height=840' : 'noopener');
    }
  });
}

export function initNotes(main) {
  windowActions();
  const panel = document.querySelector('#notes-panel');
  const opener = document.querySelector('#open-notes');
  const form = panel.querySelector('#notes-form');
  const search = panel.querySelector('input[type=search]');
  const kind = panel.querySelector('select');
  const list = panel.querySelector('#notes-list');
  const feedback = panel.querySelector('#notes-feedback');
  const pins = document.querySelector('#note-pins');
  const toast = document.querySelector('#notes-toast');
  const ports = new Map();
  let revision = -1, items = [], filter = 'all', draft, busy = false, loading, reload = false;
  let pendingLocation, locateTimer, toastTimer, lastFocus, minimized = false;
  let limit = 60;
  const opened = () => panel.hasAttribute('data-open');
  const activeFrame = () => document.querySelector('dialog.research-reader[open] iframe') || main.querySelector(selectors);
  const page = () => readingContext(activeFrame());
  const find = id => items.find(item => item.id === id);
  if (!panel.showPopover) panel.hidden = true;

  function announce(message, error = false) {
    feedback.textContent = opened() ? message : '';
    feedback.classList.toggle('error',error);
    if (!opened()) {
      clearTimeout(toastTimer);
      toast.textContent = message;
      toast.hidden = false;
      toastTimer = setTimeout(() => { toast.hidden = true; },error ? 6000 : 2300);
    }
  }

  function paintPins() {
    const scope = page().scope;
    const pinned = items.filter(note => note.pinned && !note.deleted && (note.scope === scope || note.scope === 'global'));
    if (!pinned.length) { pins.replaceChildren(); return; }
    const first = pinned[0];
    const markup = '<section class="sticky-note" data-color="' + first.color + '"><header><button data-pin-list>置顶 · '
      + pinned.length + '</button><button data-pin-fold aria-label="' + (minimized ? '展开便签' : '折叠便签')
      + '">' + (minimized ? '＋' : '−') + '</button></header>' + (minimized ? '' :
        '<button class="sticky-text" data-edit="' + first.id + '">' + safe((first.body || first.quote).slice(0,180)) + '</button>') + '</section>';
    if (pins.innerHTML !== markup) pins.innerHTML = markup;
  }

  function drawList() {
    if (!opened()) return;
    const current = page();
    panel.querySelector('[data-new="page"]').textContent = current.scope.startsWith('task:') ? '＋ 任务便签' : '＋ 本页批注';
    for (const el of panel.querySelectorAll('[data-filter]')) el.setAttribute('aria-pressed',String(filter === el.dataset.filter));
    const term = search.value.trim().toLocaleLowerCase();
    const matches = items.filter(item => {
      if (item.deleted !== (filter === 'trash')) return false;
      if (filter === 'here' && item.scope !== current.scope) return false;
      if (filter === 'pinned' && !item.pinned) return false;
      if (kind.value && item.kind !== kind.value) return false;
      return !term || [item.title,item.body,item.quote].some(text => text.toLocaleLowerCase().includes(term));
    });
    matches.sort((a,b) => Number(b.pinned) - Number(a.pinned) || b.revision - a.revision);
    const cards = matches.slice(0,limit).map(item => {
      const label = item.kind === 'memo' ? names.memo : item.title;
      const actions = item.deleted ? '<button data-do="restore">恢复</button>'
        : (item.scope !== 'global' ? '<button data-do="locate">' + (item.quote ? '定位原文' : '打开来源') + '</button>' : '')
        + '<button data-do="edit">编辑</button><button data-do="pin">' + (item.pinned ? '取消置顶' : '置顶') + '</button>'
        + '<button data-do="trash" aria-label="移入回收站">移除</button>';
      return '<article data-note="' + item.id + '" data-color="' + item.color + '"><header><strong>' + safe(label)
        + '</strong><time>' + shortDate(item.updated_at) + '</time></header>'
        + (item.quote ? '<blockquote>' + safe(item.quote) + '</blockquote>' : '')
        + (item.body ? '<p>' + safe(item.body) + '</p>' : '')
        + '<footer>' + actions + '</footer></article>';
    });
    list.innerHTML = (cards.join('') || '<p class="notes-empty">' + (revision < 0 ? '正在读取笔记…'
      : filter === 'trash' ? '回收站为空' : term || kind.value ? '没有匹配的笔记' : '暂无笔记') + '</p>')
      + (matches.length > limit ? '<button data-more>显示更多 · 还有 ' + (matches.length-limit) + ' 条</button>' : '');
  }

  function openPanel(nextFilter) {
    if (nextFilter) { filter = nextFilter; kind.value = ''; search.value = ''; }
    if (!opened()) {
      lastFocus = document.activeElement;
      const modal = document.querySelector('dialog.research-reader[open]');
      if (modal) modal.append(panel);
      else if (panel.parentNode !== document.body) document.body.append(panel);
      if (panel.showPopover) panel.showPopover();
      else panel.hidden = false;
      panel.setAttribute('data-open','');
      opener.setAttribute('aria-expanded','true');
      document.body.classList.add('notes-open');
      toast.hidden = true;
      feedback.textContent = '';
    }
    drawList();
    if (!draft) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
        if (saved?.id) edit(saved,false);
      } catch { /* No saved draft. */ }
    }
  }

  function closePanel() {
    if (!opened()) return;
    if (panel.hidePopover && panel.matches(':popover-open')) panel.hidePopover();
    else if (!panel.hidePopover) panel.hidden = true;
    panel.removeAttribute('data-open');
    document.body.classList.remove('notes-open');
    opener.setAttribute('aria-expanded','false');
    if (panel.parentNode !== document.body) document.body.append(panel);
    if (lastFocus?.isConnected) lastFocus.focus({preventScroll:true});
    list.replaceChildren();
  }

  function saveDraft() {
    try {
      if (draft) sessionStorage.setItem(draftKey,JSON.stringify(draft));
      else sessionStorage.removeItem(draftKey);
    } catch { /* Keep the in-window draft. */ }
  }

  function edit(item, focus = true) {
    if (busy) return;
    if (draft && item) {
      announce('先保存或取消当前草稿。');
      form.querySelector('textarea')?.focus();
      return;
    }
    draft = item ? {...item} : null;
    saveDraft();
    if (!item) { form.replaceChildren(); return; }
    const swatches = Object.entries(colors).map(([value,label]) => '<button type="button" data-color="' + value
      + '" aria-label="' + label + '" title="' + label + '" aria-pressed="' + (value === draft.color) + '"></button>').join('');
    form.innerHTML = '<form><header><strong>' + names[item.kind] + '</strong>'
      + (item.scope === 'global' ? '' : '<span>' + safe(item.title) + '</span>') + '</header>'
      + (item.quote ? '<blockquote>' + safe(item.quote) + '</blockquote>' : '')
      + '<textarea aria-label="笔记内容" maxlength="40000" rows="5" placeholder="' + (item.quote ? '写下批注…' : '写下备忘…') + '"></textarea>'
      + '<div class="note-tools"><div class="note-colors" role="group" aria-label="标记颜色">' + swatches
      + '</div><label><input type="checkbox" ' + (item.pinned ? 'checked' : '') + '>置顶</label>'
      + '<button type="button" data-cancel>取消</button><button class="note-primary" type="submit" title="⌘ Enter">保存</button></div></form>';
    const area = form.querySelector('textarea');
    area.value = item.body;
    area.addEventListener('input', () => { draft.body = area.value; saveDraft(); });
    form.querySelector('input').onchange = e => { draft.pinned = e.target.checked; saveDraft(); };
    if (focus) area.focus();
  }

  function newItem(context, fields) {
    return {...context,id:crypto.randomUUID(),revision:0,body:'',quote:'',prefix:'',suffix:'',position:-1,
      color:'yellow',deleted:false,pinned:false,...fields};
  }

  function marks(frame) {
    const channel = ports.get(frame);
    if (!channel) return;
    if (!frame.isConnected || frame.src !== channel.url) {
      channel.port.close();
      ports.delete(frame);
      return;
    }
    const visible = items.filter(item => !item.deleted && item.scope === channel.scope && item.quote);
    channel.port.postMessage({type:'marks',items:visible.map(({id,quote,prefix,suffix,position,color,kind}) =>
      ({id,quote,prefix,suffix,position,color,kind}))});
    if (pendingLocation && pendingLocation.scope === channel.scope && frame === activeFrame()) {
      channel.port.postMessage({type:'locate',id:pendingLocation.id});
    }
  }

  function render() {
    for (const frame of ports.keys()) marks(frame);
    drawList();
    paintPins();
  }

  async function sync() {
    if (loading) { reload = true; return loading; }
    loading = (async () => {
      try {
        const response = await request(api + (revision >= 0 ? '?since=' + revision : ''),
          {cache:'no-store',signal:AbortSignal.timeout(8000)});
        if (response.status === 204) return;
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (data.revision < revision) return;
        revision = data.revision;
        items = data.items;
        render();
      } catch {
        announce('暂时无法读取笔记，请重新打开笔记面板。',true);
      }
    })().finally(() => {
      loading = null;
      if (reload) { reload = false; void sync(); }
    });
    return loading;
  }

  async function save(item, changes, fromForm = false) {
    if (busy) { announce('正在保存，请稍后再试。'); return; }
    busy = true;
    const submit = form.querySelector('[type=submit]');
    if (submit) submit.disabled = true;
    const controls = fromForm ? form.querySelectorAll('textarea,input,button') : [];
    for (const control of controls) control.disabled = true;
    let ok = false;
    try {
      const response = await request(api,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:item.id,expected_revision:item.revision,...changes}),signal:AbortSignal.timeout(8000)});
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          await sync();
          if (fromForm) {
            draft.id = crypto.randomUUID();
            draft.revision = 0;
            saveDraft();
            throw new Error('另一窗口已修改此条。当前草稿已保留，再次保存会新增一份。');
          }
        }
        throw new Error(data.error || '未能保存');
      }
      if (!find(data.item.id) || find(data.item.id).revision <= data.item.revision) {
        items = [data.item,...items.filter(other => other.id !== data.item.id)];
      }
      ok = true;
      render();
      announce(changes.deleted ? '已移入回收站，可恢复' : changes.deleted === false && item.deleted ? '已恢复' : '已保存');
    } catch (error) {
      announce(error instanceof TypeError || error.name === 'TimeoutError' ? '保存失败，请检查连接后重试。' : error.message,true);
    } finally {
      busy = false;
      if (submit) submit.disabled = false;
      for (const control of controls) control.disabled = false;
      if (ok && fromForm) {
        edit(null);
        filter = 'all'; search.value = ''; kind.value = ''; limit = 60;
        drawList();
        list.scrollTop = 0;
      }
      if (!ok && !fromForm && !item.revision) {
        const message = opened() ? feedback.textContent : toast.textContent;
        openPanel();
        edit(item);
        announce(message,true);
      }
    }
  }

  function locate(item) {
    const same = page().scope === item.scope;
    clearTimeout(locateTimer);
    pendingLocation = item.quote ? item : null;
    if (!same) {
      const modal = panel.closest('dialog[open]');
      if (modal) closePanel();
      location.hash = item.route;
    }
    if (!item.quote) { closePanel(); return; }
    locateTimer = setTimeout(() => {
      if (pendingLocation) announce('当前来源未能定位这段文字，摘录仍保存在笔记中。',true);
      pendingLocation = null;
    },8000);
    if (same) marks(activeFrame());
  }

  function openFromButton() {
    if (opened()) { closePanel(); return; }
    openPanel();
    void sync();
    if (!draft) search.focus();
  }
  opener.addEventListener('click', openFromButton);
  panel.querySelector('[data-notes-close]').onclick = closePanel;
  panel.querySelector('#notes-switch').onclick = event => {
    const next = event.target.closest('[data-filter]')?.dataset.filter;
    if (!next) return;
    filter = next;
    limit = 60;
    drawList();
  };
  search.oninput = kind.onchange = () => { limit = 60; drawList(); list.scrollTop = 0; };
  document.addEventListener('click',event => {
    const el = event.target.closest('button');
    if (!el) return;
    if (el.hasAttribute('data-notes-toggle')) { openFromButton(); return; }
    if (el.hasAttribute('data-new-task-note') || (panel.contains(el) && el.dataset.new)) {
      openPanel();
      const global = el.dataset.new === 'memo';
      const context = global ? {route:'#projects',scope:'global',title:'全局备忘'} : page();
      const type = global ? 'memo' : context.scope.startsWith('task:') ? 'task' : 'comment';
      edit(newItem(context,{kind:type,pinned:type !== 'comment'}));
      return;
    }
    if (el.hasAttribute('data-cancel') && form.contains(el)) { edit(null); feedback.textContent = ''; return; }
    if (el.dataset.color && form.contains(el) && draft) {
      draft.color = el.dataset.color;
      for (const swatch of form.querySelectorAll('[data-color]')) swatch.setAttribute('aria-pressed',String(draft.color === swatch.dataset.color));
      saveDraft();
      return;
    }
    if (pins.contains(el)) {
      if (el.hasAttribute('data-pin-fold')) { minimized = !minimized; paintPins(); return; }
      openPanel('pinned');
      if (el.dataset.edit) edit(find(el.dataset.edit));
      return;
    }
    if (!list.contains(el)) return;
    if (el.hasAttribute('data-more')) { limit += 60; drawList(); return; }
    const item = find(el.closest('[data-note]')?.dataset.note);
    if (!item) return;
    switch (el.dataset.do) {
      case 'edit': edit(item); break;
      case 'trash': void save(item,{deleted:true}); break;
      case 'restore': void save(item,{deleted:false}); break;
      case 'pin': void save(item,{pinned:!item.pinned}); break;
      case 'locate': locate(item); break;
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!draft || busy) return;
    const {id,revision,created_at,updated_at,...fields} = draft;
    if (fields.quote) fields.kind = fields.body.trim() ? 'comment' : 'highlight';
    if (!fields.body.trim() && !fields.quote) { announce('请填写笔记内容。',true); return; }
    void save(draft,fields,true);
  });
  document.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && opened()) { e.preventDefault(); e.stopImmediatePropagation(); closePanel(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && form.contains(e.target)) {
      e.preventDefault();
      form.querySelector('form')?.requestSubmit();
    }
  },true);

  window.addEventListener('message',event => {
    if (event.origin !== 'null' || event.data?.type !== 'ww-notes-ready' || event.ports.length !== 1) return;
    const frame = [...document.querySelectorAll(selectors)].find(el => el.contentWindow === event.source);
    if (!frame || !frame.hasAttribute('sandbox')) return;
    const url = new URL(frame.src);
    if (url.origin !== location.origin || event.data.path !== url.pathname || !/^\/api\/v1\/(research\/evidence|library\/source)\//.test(url.pathname)) return;
    const port = event.ports[0];
    const context = readingContext(frame);
    ports.get(frame)?.port.close();
    ports.set(frame,{port,scope:context.scope,url:frame.src});
    port.onmessage = ({data}) => {
      if (!frame.isConnected || frame !== activeFrame() || ports.get(frame)?.port !== port) return;
      if (data?.type === 'located' && data.id === pendingLocation?.id) {
        clearTimeout(locateTimer);
        pendingLocation = null;
        if (data.found) closePanel();
        else announce('原文已变化，未找到唯一匹配。摘录仍保留。',true);
      } else if (data?.type === 'select') {
        const item = find(data.id);
        if (!item || item.deleted || item.scope !== context.scope) return;
        openPanel('here');
        edit(item);
      } else if (data?.type === 'create' && ['comment','highlight'].includes(data.kind)
                 && Object.hasOwn(colors,data.color) && typeof data.quote === 'string' && data.quote.trim()) {
        const {kind,color,quote,position,prefix,suffix} = data;
        if (typeof prefix !== 'string' || typeof suffix !== 'string' || !Number.isSafeInteger(position)) return;
        const item = newItem(context,{kind,color,quote,position,prefix,suffix});
        if (kind === 'highlight') void save(item,item);
        else { openPanel('here'); edit(item); }
      }
    };
    marks(frame);
    paintPins();
  });

  function routeChanged() {
    for (const [frame,channel] of ports) {
      if (!frame.isConnected || frame.src !== channel.url) { channel.port.close(); ports.delete(frame); }
    }
    if (!panel.isConnected) { document.body.append(panel); closePanel(); }
    if (panel.closest('dialog:not([open])')) closePanel();
    drawList();
    paintPins();
  }
  const observer = new MutationObserver(routeChanged);
  observer.observe(main,{childList:true});
  for (const dialog of document.querySelectorAll('dialog.research-reader')) {
    observer.observe(dialog,{childList:true,attributes:true,attributeFilter:['open']});
  }
  window.addEventListener('ww-library-selection',routeChanged);
  window.addEventListener('ww-notes-change',sync);
  window.addEventListener('pageshow', () => { if (revision < 0 && !loading) void sync(); });
  onViewActivity( () => { if (!viewPaused()) void sync(); });
}
