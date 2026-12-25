import {scopedKey} from './scope.js';
// Imported snapshots are read-only. Links always point back into the local hash router.
import {href, safe, shortDate} from './format.js';
import {message} from './chat-format.js';

const CHAT = '#agents/chats', TREE = '#agents', WATCH = '#agents/observer', BRIEF = WATCH + '/brief';
const views = new Map([[CHAT, '项目对话'], [TREE, 'Agent 拓扑'], [WATCH, '项目观察'], [BRIEF, '项目简报']]);
const labels = new Map([['active', '进行中'], ['done', '已完成'], ['waiting', '等待中'], ['blocked', '受阻'], ['idle', '空闲'], ['failed', '失败']]);
const parts = new Map([['thread', '对话'], ['request', '提问'], ['reply', '回复']]);
const str = value => typeof value === 'string' ? value : '';
const rows = items => Array.isArray(items) ? items.filter(item => str(item?.id)) : [];
const stamp = value => Date.parse(str(value)) || 0;
const date = value => '<time title="' + safe(str(value)) + '">' + safe(shortDate(str(value))) + '</time>';
const preview = value => str(value).slice(0, 165).replace(/\s+/g, ' ').trim();
const empty = text => '<p class="act-empty">' + safe(text) + '</p>';
const link = (route, text, params = {}) => '<a href="' + url(route, params) + '">' + safe(text) + '</a>';
const url = (route, params) => safe(route + (Object.keys(params).length ? '?' + new URLSearchParams(params) : ''));
const button = (action, label, extra = '') => '<button type="button" data-act="' + action + '" ' + extra + '>' + label + '</button>';
const status = key => '<span class="act-state" data-status="' + (labels.has(key) ? key : 'unknown') + '">'
  + (labels.get(key) || '未记录') + '</span>';
const markId = (turn, part) => JSON.stringify([turn, part]);
const idLabel = id => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? 'UUID' : 'ID';
const byId = items => new Map(items.map(item => [item.id, item]));

function projectView(snapshot, hash) {
  const [route, search] = hash.split('?');
  const params = new URLSearchParams(search);
  const agents = rows(snapshot.agents);
  const chats = rows(snapshot.conversations).map(chat => {
    const turns = rows(chat.turns);
    if (route === CHAT && chat.id === params.get('thread')) {
      turns.reverse().sort((a, b) => stamp(b.at) - stamp(a.at));
    }
    return {...chat, turns};
  }).sort((a, b) => stamp(b.updated_at) - stamp(a.updated_at));
  const tasks = rows(snapshot.tasks);
  const chatsByAgent = new Map();
  for (const chat of chats) {
    if (!chatsByAgent.has(chat.agent_id)) chatsByAgent.set(chat.agent_id, []);
    chatsByAgent.get(chat.agent_id).push(chat);
  }
  return {
    project: str(snapshot.project?.id), title: str(snapshot.project?.title),
    route: views.has(route) ? route : TREE, params, agents, chats, tasks,
    agentsById: byId(agents), tasksById: byId(tasks), chatsByAgent,
    current: chats.find(c => c.id === params.get('thread')),
    marksView: params.get('view') === 'marks'
  };
}

function heading({route, title}) {
  return '<header class="act-heading"><div><h1>' + views.get(route) + '</h1><small>' + safe(title)
    + ' · 导入快照</small></div><nav aria-label="Agent 视图" class="agents-nav">'
    + [...views].map(([path, text]) => '<a href="' + path + '"' + (path === route ? ' aria-current="page"' : '')
      + '>' + text.replace(/^(项目|Agent )/, '') + '</a>').join('') + '</nav></header>';
}

function taskRow(task) {
  const known = Number.isFinite(task.done) && task.done >= 0 && Number.isFinite(task.target) && task.target > 0;
  const title = safe(str(task.title) || task.id);
  const name = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(task.id) ? '<a href="' + safe(href(task.id)) + '">' + title + '</a>' : title;
  return '<li class="act-task"><div class="act-line"><span>' + name + '</span>'
    + status(task.status) + '</div>' + (known ? '<div class="act-line"><progress aria-label="任务进度" max="'
      + task.target + '" value="' + Math.min(task.done, task.target) + '"></progress><small>'
      + task.done + ' / ' + task.target + '</small></div>' : '') + '</li>';
}

function agentChats(view, agent) {
  const chats = view.chatsByAgent.get(agent.id) || [];
  return chats.length ? '<div class="act-related">' + chats.map(chat =>
    link(CHAT, str(chat.title) || chat.id, {thread: chat.id})).join('') + '</div>' : '';
}

// A queue of roots and an iterative walk keep cycles, missing parents and very deep trees readable.
function topology(view) {
  const children = new Map(), roots = [], visited = new Set(), output = [];
  for (const agent of view.agents) {
    if (!view.agentsById.has(agent.parent_id)) roots.push(agent);
    else {
      if (!children.has(agent.parent_id)) children.set(agent.parent_id, []);
      children.get(agent.parent_id).push(agent);
    }
  }
  for (const root of [...roots, ...view.agents]) {
    const stack = [[root, 0]];
    while (stack.length) {
      const [agent, depth] = stack.pop();
      if (visited.has(agent.id)) continue;
      visited.add(agent.id);
      const parent = view.agentsById.get(agent.parent_id);
      const parentTitle = parent ? str(parent.title) || parent.id : str(agent.parent_id);
      const chats = view.chatsByAgent.get(agent.id) || [];
      const tasks = new Set(Array.isArray(agent.task_ids) ? agent.task_ids.filter(id => view.tasksById.has(id)) : []);
      output.push('<li data-level="' + Math.min(depth, 5) + '" data-agent="' + safe(agent.id) + '">'
        + '<div class="act-branch"><div class="act-line"><h2>' + link(WATCH, str(agent.title) || agent.id, {agent: agent.id})
        + '</h2>' + status(agent.status) + '</div><small>'
        + safe([str(agent.role), parentTitle && '上级 · ' + parentTitle, parentTitle && !parent && '上级未导入',
          parent && !depth && '请核对上级关系'].filter(Boolean).join(' / ')) + '</small>'
        + (str(agent.summary) ? '<p>' + safe(agent.summary) + '</p>' : '') + '</div>'
        + '<div class="act-meta">' + date(agent.updated_at)
        + link(WATCH, tasks.size + ' 项任务 · ' + chats.length + ' 个对话 →', {agent: agent.id}) + '</div></li>');
      for (const child of [...(children.get(agent.id) || [])].reverse()) stack.push([child, depth + 1]);
    }
  }
  return '<section class="act-sheet"><div class="act-line"><strong>' + view.agents.length
    + ' 个 Agent</strong><small>按上级关系排列 · 选择名称查看工作记录</small></div>'
    + (output.length ? '<ol class="act-tree">' + output.join('') + '</ol>' : empty('快照中没有 Agent。')) + '</section>';
}

function observer(view) {
  const selected = view.params.get('agent');
  const agents = [...view.agents].sort((a, b) => stamp(b.updated_at) - stamp(a.updated_at));
  const cards = agents.map(agent => {
    const assigned = [...new Set(Array.isArray(agent.task_ids) ? agent.task_ids : [])]
      .map(id => view.tasksById.get(id)).filter(Boolean);
    return '<article class="act-sheet" tabindex="-1" data-agent="' + safe(agent.id) + '"'
      + (selected === agent.id ? ' data-aim' : '') + '><header class="act-line"><h2>' + safe(str(agent.title) || agent.id)
      + '</h2>' + status(agent.status) + '</header><small>' + (str(agent.role) ? safe(agent.role) + ' · ' : '')
      + date(agent.updated_at) + '</small><p>' + safe(str(agent.summary) || '暂无进展摘要') + '</p>'
      + (assigned.length ? '<ul>' + assigned.map(taskRow).join('') + '</ul>' : '') + agentChats(view, agent) + '</article>';
  });
  return '<div class="act-watch"><section aria-label="Agent 工作记录">'
    + (selected && !view.agentsById.has(selected) ? empty('快照中没有这个 Agent。') : '')
    + (cards.join('') || empty('快照中没有 Agent。')) + '</section><aside class="act-sheet"><h2>全部任务 · '
    + view.tasks.length + '</h2>' + (view.tasks.length ? '<ul>' + view.tasks.map(taskRow).join('') + '</ul>'
      : empty('快照中没有任务。')) + '</aside></div>';
}

function brief(view) {
  const count = key => view.tasks.filter(task => task.status === key).length;
  const issue = item => ['waiting', 'blocked', 'failed'].includes(item.status);
  const pending = view.tasks.filter(issue);
  const agents = [...view.agents].sort((a, b) => Number(issue(b)) - Number(issue(a)) || stamp(b.updated_at) - stamp(a.updated_at));
  return '<article class="act-sheet act-brief"><div class="act-line"><h2>进展摘要</h2>' + button('brief', '复制简报')
    + '</div><div data-brief><h3>' + safe(view.title) + '</h3><p>' + view.tasks.length + ' 项任务 · 已完成 '
    + count('done') + ' · 进行中 ' + count('active') + ' · 等待中 ' + count('waiting') + ' · 受阻 ' + count('blocked')
    + ' · 空闲 ' + count('idle') + (count('failed') ? ' · 失败 ' + count('failed') : '') + '</p><h3>需要关注</h3>'
    + (pending.length ? '<ul>' + pending.map(taskRow).join('') + '</ul>' : empty('没有标为等待、受阻或失败的任务。'))
    + '<h3>Agent 进展</h3>' + (agents.map(agent => '<section><div class="act-line"><strong>'
      + link(WATCH, str(agent.title) || agent.id, {agent: agent.id}) + '</strong>' + status(agent.status)
      + date(agent.updated_at) + '</div><p>' + safe(str(agent.summary) || '暂无进展摘要') + '</p></section>').join('')
      || empty('快照中没有 Agent。'))
    + '<h3>最近对话</h3>' + (view.chats.slice(0, 5).map(chat => '<div class="act-line">'
      + link(CHAT, str(chat.title) || chat.id, {thread: chat.id}) + date(chat.updated_at) + '</div>').join('')
      || empty('快照中没有对话。')) + '</div></article>';
}

// Partition by the complete tuple, including separators that may appear in imported IDs.
function keyFor(project, thread) {
  return scopedKey('workweft-lite:marks:1:') + JSON.stringify([project, thread]);
}

function readMarks(storage, project, thread) {
  if (!project || !thread || !storage) throw new Error('Local marks unavailable');
  const raw = storage.getItem(keyFor(project, thread));
  const rows = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error('Invalid marks');
  const marks = new Map();
  for (const row of rows) {
    if (!parts.has(row?.part) || typeof row.turn !== 'string' || (row.part === 'thread') !== !row.turn
      || typeof row.star !== 'boolean' || typeof row.note !== 'string' || !Number.isFinite(row.at)) {
      throw new Error('Invalid mark');
    }
    marks.set(markId(row.turn, row.part), row);
  }
  return marks;
}

export function updateMark(storage, project, thread, turn, part, change) {
  if (!parts.has(part) || typeof turn !== 'string' || (part === 'thread') !== !turn) throw new Error('Invalid target');
  const marks = readMarks(storage, project, thread);
  const key = markId(turn, part);
  const item = marks.get(key) || {turn, part, star: false, note: ''};
  if (typeof change.star === 'boolean') item.star = change.star;
  if (typeof change.note === 'string') item.note = change.note.trim();
  item.at = Date.now();
  if (item.note || item.star) marks.set(key, item);
  else marks.delete(key);
  storage.setItem(keyFor(project, thread), JSON.stringify([...marks.values()]));
  return marks;
}

function chatList(view, query = '', filter = '') {
  const match = (...fields) => fields.some(field => str(field).toLocaleLowerCase().includes(query));
  const items = [];
  for (const chat of view.chats) {
    const agent = view.agentsById.get(chat.agent_id);
    const marks = view.marks.get(chat.id);
    const title = str(chat.title) || chat.id;
    if (view.marksView) {
      if (!marks.size) continue;
      const turns = byId(chat.turns);
      for (const mark of marks.values()) {
        if (filter && !mark[filter]) continue;
        const source = mark.turn ? str(turns.get(mark.turn)?.[mark.part]) : title;
        if (!match(title, mark.note, source)) continue;
        const active = chat === view.current && view.params.get('part') === mark.part && view.params.get('turn') === mark.turn;
        const href = url(CHAT, {thread: chat.id, view: 'marks', turn: mark.turn, part: mark.part});
        items.push({at: mark.at, html: '<a href="' + href + '"' + (active ? ' aria-current="page"' : '') + '>'
          + '<strong>' + safe(title) + '</strong><small>' + (mark.star ? '★ 星标 · ' : '') + parts.get(mark.part)
          + (mark.note ? ' · 批注' : '') + '</small><span>' + safe(preview(mark.note || source)) + '</span>'
          + (source ? '' : '<small>快照未包含原消息</small>') + '</a>'});
      }
    } else {
      if (filter && chat.goal?.status !== filter) continue;
      if (!match(title, chat.id, agent?.title, chat.goal?.text)) continue;
      const star = marks.get(markId('', 'thread'))?.star;
      items.push({html: '<a href="' + url(CHAT, {thread: chat.id}) + '"'
        + (view.current === chat ? ' aria-current="page"' : '') + '><strong>' + (star ? '★ ' : '') + safe(title)
        + '</strong><small>' + (str(agent?.title) ? safe(agent.title) + ' · ' : '') + chat.turns.length + ' 轮'
        + (marks.size ? ' · ' + marks.size + ' 条标记' : '') + '</small><small>'
        + (chat.goal ? status(chat.goal.status) : '') + date(chat.updated_at) + '</small></a>'});
    }
  }
  if (view.marksView) items.sort((a, b) => b.at - a.at);
  const hint = query || filter ? '没有匹配的记录。' : view.marksView ? '还没有星标或批注。' : '快照中没有对话。';
  return {count: items.length, html: items.map(item => item.html).join('') || empty(hint)};
}

function markTools(part) {
  return '<div class="act-tools"><button type="button" data-cm="star" aria-label="标星' + parts.get(part)
    + '" aria-pressed="false">☆</button><button type="button" data-cm="note" aria-label="批注' + parts.get(part)
    + '">批注</button></div>';
}

function bubble(part, text) {
  return '<section class="act-message" tabindex="-1" data-part="' + part + '"><div class="act-line"><h3>'
    + parts.get(part) + '</h3>' + markTools(part) + '</div><div class="cx-rich">' + message(text)
    + '</div><div data-note></div></section>';
}

function reader(view) {
  const chat = view.current;
  if (!chat) {
    if (view.params.has('thread')) return empty('当前快照中没有这条对话。');
    const goals = view.chats.filter(chat => str(chat.goal?.text));
    if (view.marksView) return '<h2>我的标记</h2>' + empty('选择标记，跳回对应的提问、回复或对话。标记仅保存在这个浏览器中。');
    return '<h2>对话目标</h2>' + (goals.map(chat => '<section class="act-overview"><div class="act-line">'
      + link(CHAT, str(chat.title) || chat.id, {thread: chat.id}) + status(chat.goal.status) + '</div><p>'
      + safe(preview(chat.goal.text)) + '</p></section>').join('') || empty('请选择一条对话查看记录。'));
  }
  const agent = view.agentsById.get(chat.agent_id);
  const aimed = view.params.get('turn') || chat.turns[0]?.id;
  const turns = chat.turns.map((turn, index) => '<details class="act-turn" data-turn="' + safe(turn.id)
    + '"' + (turn.id === aimed ? ' open' : '') + '><summary><span><b>第 ' + (chat.turns.length-index) + ' 轮</b><span>'
    + safe(preview(str(turn.request) || turn.reply) || '空记录') + '</span></span><small data-mark-count></small>'
    + status(turn.status) + date(turn.at) + '</summary></details>').join('');
  return '<header data-part="thread" tabindex="-1"><div class="act-line"><h2>' + safe(str(chat.title) || chat.id)
    + '</h2>' + markTools('thread') + '</div><div class="act-line act-byline">'
    + (agent ? link(WATCH, str(agent.title) || agent.id, {agent: agent.id}) : '') + date(chat.updated_at)
    + button('uuid', '复制 ' + idLabel(chat.id), 'data-cx-copy-id data-cx-uuid="' + safe(chat.id)
      + '" aria-label="复制对话 ' + idLabel(chat.id) + '"')
    + '<code data-uuid>' + safe(chat.id) + '</code></div><div data-note></div></header>'
    + (str(chat.goal?.text) ? '<details class="act-goal"' + (chat.goal.text.length < 280 ? ' open' : '')
      + '><summary>目标 ' + status(chat.goal.status) + date(chat.goal.at) + '</summary><div class="cx-rich">'
      + message(chat.goal.text) + '</div></details>' : '')
    + '<div class="act-line act-log"><strong>' + chat.turns.length + ' 轮对话</strong><small>最新在前</small>'
    + (turns ? button('fold', '全部展开', 'data-cx-expand') : '') + '</div>' + (turns || empty('没有导入消息。'));
}

function conversations(view) {
  const list = chatList(view);
  const choices = view.marksView ? [['star', '星标'], ['note', '批注']] : [...labels];
  const search = view.marksView ? '搜索标记和批注' : '搜索标题、目标、Agent 或 UUID';
  return '<div class="act-grid' + (view.params.has('thread') ? ' reading' : '') + '"><aside>'
    + '<div class="act-filters"><nav aria-label="浏览范围"><a href="' + CHAT + '"' + (!view.marksView ? ' aria-current="page"' : '')
    + '>对话</a><a href="' + CHAT + '?view=marks"' + (view.marksView ? ' aria-current="page"' : '')
    + '>我的标记 <span data-cm-count></span></a></nav><input type="search" data-cx-search aria-label="' + search
    + '" placeholder="' + search + '"><div class="act-line"><select data-cx-filter aria-label="筛选记录"><option value="">'
    + (view.marksView ? '全部标记' : '全部目标状态') + '</option>' + choices.map(([value, label]) => '<option value="'
      + value + '">' + label + '</option>').join('') + '</select><small data-cx-count aria-live="polite">'
    + list.count + ' 条</small></div></div><nav data-cx-list aria-label="' + (view.marksView ? '项目标记' : '项目对话列表')
    + '">' + list.html + '</nav></aside><section class="act-reader" aria-label="只读对话"><div class="act-line act-toolbar">'
    + '<a data-cx-list-toggle href="' + CHAT + (view.marksView ? '?view=marks' : '') + '">← '
    + (view.marksView ? '我的标记' : '对话列表') + '</a>' + button('focus', '专注阅读', 'data-cx-focus aria-pressed="false"')
    + '<small>标记仅存于本浏览器</small>' + (view.marksView ? link(CHAT, '对话列表') : link(CHAT, '我的标记', {view: 'marks'}))
    + '</div><div data-cx-body tabindex="0">' + reader(view) + '</div></section></div>';
}

export function activityPage(snapshot, hash, storage) {
  const view = projectView(snapshot, hash);
  if (view.route === CHAT) {
    view.marks = new Map();
    for (const chat of view.chats) {
      try {
        view.marks.set(chat.id, readMarks(storage, view.project, chat.id));
      } catch {
        view.storageError = true;
        view.marks.set(chat.id, new Map());
      }
    }
  }
  const render = new Map([[CHAT, conversations], [TREE, topology], [WATCH, observer], [BRIEF, brief]]);
  const html = '<section class="act-page' + (view.route === CHAT ? ' cx-page' : '') + '">' + heading(view)
    + '<div data-cx-notice role="status">' + (view.storageError ? '部分本地标记无法读取，原有记录未改动。' : '') + '</div>'
    + render.get(view.route)(view) + '</section>';
  return {html, view};
}

export function mountActivity(main, snapshot) {
  const owner = new AbortController();
  const {signal} = owner;
  const cleanup = () => owner.abort();
  let storage;
  try { storage = window.localStorage; } catch { /* Private browsing may block storage. */ }
  const {html, view} = activityPage(snapshot, location.hash, storage);
  main.innerHTML = html;
  const root = main.querySelector('.act-page');
  const get = selector => root.querySelector(selector);
  const notice = text => { get('[data-cx-notice]').textContent = text; };
  function aim(target) {
    if (!target) return;
    target.setAttribute('data-aim', '');
    target.focus({preventScroll: true});
    target.scrollIntoView({block: 'nearest'});
  }
  async function copy(source, label) {
    try {
      await navigator.clipboard.writeText(source.innerText);
      if (!signal.aborted) notice(label + '已复制。');
    } catch {
      if (signal.aborted) return;
      window.getSelection()?.selectAllChildren(source);
      notice('剪贴板不可用，请手动复制选中的' + label + '。');
    }
  }

  if (view.route !== CHAT) {
    get('[data-act="brief"]')?.addEventListener('click', () => copy(get('[data-brief]'), '简报'), {signal});
    aim(get('[data-aim]'));
    return cleanup;
  }

  const chat = view.current;
  const turns = byId(chat?.turns || []);
  const list = get('[data-cx-list]');
  const search = get('[data-cx-search]');
  const filter = get('[data-cx-filter]');
  const grid = get('.act-grid');
  const activeMarks = () => view.marks.get(chat?.id);
  const targetId = box => markId(box.closest('[data-turn]')?.dataset.turn || '', box.dataset.part);

  function refreshList() {
    const result = chatList(view, search.value.toLocaleLowerCase().trim(), filter.value);
    const focus = list.contains(document.activeElement) && document.activeElement.getAttribute('href');
    list.innerHTML = result.html;
    if (focus) [...list.querySelectorAll('a')].find(a => a.getAttribute('href') === focus)?.focus({preventScroll: true});
    get('[data-cx-count]').textContent = result.count + ' 条';
  }
  search.addEventListener('input', refreshList, {signal});
  filter.addEventListener('change', refreshList, {signal});

  function paint(box) {
    const item = activeMarks().get(targetId(box));
    const star = box.querySelector('[data-cm="star"]');
    star.textContent = item?.star ? '★' : '☆';
    star.setAttribute('aria-pressed', String(!!item?.star));
    star.title = (item?.star ? '取消标星' : '标星') + parts.get(box.dataset.part);
    star.setAttribute('aria-label', star.title);
    const note = box.querySelector('[data-note]');
    if (!note.querySelector('textarea')) note.textContent = item?.note || '';
  }
  function paintMarks() {
    const count = [...view.marks.values()].reduce((sum, m) => sum + m.size, 0);
    get('[data-cm-count]').textContent = count || '';
    for (const box of root.querySelectorAll('[data-part]')) paint(box);
    for (const row of root.querySelectorAll('[data-turn]')) {
      const n = ['reply', 'request'].filter(p => activeMarks().has(markId(row.dataset.turn, p))).length;
      row.querySelector('[data-mark-count]').textContent = n ? n + ' 条标记' : '';
    }
  }
  function changeMark(box, changes) {
    try {
      const turn = box.closest('[data-turn]')?.dataset.turn || '';
      const marks = updateMark(storage, view.project, chat.id, turn, box.dataset.part, changes);
      view.marks.set(chat.id, marks);
    } catch {
      notice('本地标记保存失败。请检查浏览器的存储权限和可用空间。');
      return false;
    }
    paintMarks();
    refreshList();
    notice('标记已在本浏览器更新。');
    return true;
  }
  function editNote(box) {
    const note = box.querySelector('[data-note]');
    if (note.querySelector('textarea')) return note.querySelector('textarea').focus();
    const text = activeMarks().get(targetId(box))?.note;
    note.innerHTML = '<label>本地批注<textarea rows="3" maxlength="4000"></textarea></label><div class="act-line">'
      + button('save', '保存批注') + button('cancel', '取消') + (text ? button('remove', '删除批注') : '') + '</div>';
    const field = note.querySelector('textarea');
    field.value = text || '';
    field.focus();
  }
  function closeNote(box) {
    box.querySelector('[data-note]').replaceChildren();
    paint(box);
    box.querySelector('[data-cm="note"]').focus();
  }

  // Parse rich text on first disclosure only. Reopening a turn keeps its draft and code-fold state.
  function openTurn(row) {
    if (!row.open || row.dataset.ready) return;
    const turn = turns.get(row.dataset.turn);
    if (!turn) return;
    row.dataset.ready = '1';
    row.insertAdjacentHTML('beforeend', (str(turn.request) ? bubble('request', turn.request) : '')
      + (str(turn.reply) ? bubble('reply', turn.reply) : empty('尚无回复。')));
    for (const box of row.querySelectorAll('[data-part]')) paint(box);
  }
  function foldLabel() {
    const control = get('[data-cx-expand]');
    if (!control) return;
    const expanded = !get('.act-turn:not([open])');
    control.textContent = expanded ? '全部折叠' : '全部展开';
    control.setAttribute('aria-expanded', String(expanded));
  }
  function jump() {
    const id = view.params.get('turn');
    const part = view.params.get('part');
    if (!chat || (!id && part !== 'thread')) return;
    const row = [...root.querySelectorAll('[data-turn]')].find(item => item.dataset.turn === id);
    if (row) { row.open = true; openTurn(row); }
    const target = part === 'thread' ? get('[data-part="thread"]')
      : [...(row?.querySelectorAll('[data-part]') || [])].find(item => item.dataset.part === part);
    if (target) aim(target);
    else if (row && !part) aim(row.querySelector('summary'));
    else notice('当前快照未包含原消息。');
  }
  root.addEventListener('toggle', event => {
    if (event.target.matches('.act-turn')) {
      openTurn(event.target);
      foldLabel();
    }
  }, {signal, capture: true});
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.target.matches('[data-note] textarea')) closeNote(event.target.closest('[data-part]'));
  }, {signal});
  root.addEventListener('click', event => {
    const control = event.target.closest('button,a');
    if (!control) return;
    if (control.getAttribute('href') === location.hash) jump();
    if (control.hasAttribute('data-cx-copy-code')) return void copy(control.closest('.cx-code').querySelector('pre code'), '代码');
    const box = control.closest('[data-part]');
    const action = control.dataset.act || control.dataset.cm;
    switch (action) {
      case 'uuid': return void copy(get('[data-uuid]'), '对话 ' + idLabel(chat.id));
      case 'focus': {
        const on = grid.classList.toggle('focus');
        control.setAttribute('aria-pressed', String(on));
        control.textContent = on ? '显示列表' : '专注阅读';
        break;
      }
      case 'fold': {
        const expand = !!get('.act-turn:not([open])');
        for (const row of root.querySelectorAll('.act-turn')) {
          row.open = expand;
          openTurn(row);
        }
        foldLabel();
        break;
      }
      case 'star': changeMark(box, {star: control.getAttribute('aria-pressed') !== 'true'}); break;
      case 'note': editNote(box); break;
      case 'cancel': closeNote(box); break;
      case 'save':
      case 'remove': {
        const note = action === 'save' ? box.querySelector('textarea').value.trim() : '';
        if (action === 'save' && !note) return notice('请输入批注内容，或取消编辑。');
        if (changeMark(box, {note})) closeNote(box);
        break;
      }
    }
  }, {signal});

  // Other tabs or split panes may edit a mark on this same project.
  const keys = new Map(view.chats.map(c => [keyFor(view.project, c.id), c.id]));
  window.addEventListener('storage', event => {
    if (event.key !== null && !keys.has(event.key)) return;
    try {
      for (const id of event.key === null ? keys.values() : [keys.get(event.key)]) {
        view.marks.set(id, readMarks(storage, view.project, id));
      }
      refreshList();
      paintMarks();
    } catch { notice('本地标记更新失败，请检查浏览器存储。'); }
  }, {signal});

  for (const row of root.querySelectorAll('.act-turn[open]')) openTurn(row);
  foldLabel();
  paintMarks();
  const selected = list.querySelector('[aria-current]');
  if (selected) list.scrollTop = Math.max(0, selected.offsetTop - list.clientHeight / 3);
  jump();
  return cleanup;
}
