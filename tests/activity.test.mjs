import assert from 'node:assert/strict';
import test from 'node:test';
import {activityPage, updateMark} from '../web/activity.js';
import {message} from '../web/chat-format.js';

function store() {
  const items = new Map();
  return {getItem(key) { return items.get(key) ?? null; }, setItem(key, value) { items.set(key, value); }};
}

function fixture() {
  return {
    project: {id: 'local', title: '测试项目'},
    agents: [
      {id: 'child', title: '校验', parent_id: 'parent', status: 'waiting', task_ids: ['step', 'step']},
      {id: 'parent', title: '整理', status: 'active', summary: '准备快照'}
    ],
    tasks: [{id: 'step', title: '检查样本', done: 2, target: 3, status: 'waiting'}],
    conversations: [{
      id: 'thread', title: '导入示例', agent_id: 'child', goal: {status: 'active', text: '复核输入'},
      turns: [{id: 'first', request: '第一条', reply: '已记录', at: '2020-02-01T00:00Z'},
        {id: 'last', request: '最新一条', at: '2020-02-02T00:00Z'}]
    }]
  };
}

test('Conversation view keeps the imported order intact and discloses the requested turn', () => {
  const data = fixture();
  const page = activityPage(data, '#agents/chats?thread=thread&turn=first', store());
  assert.match(page.html, /data-cx-uuid="thread"/);
  assert.match(page.html, /aria-label="复制对话 ID"/);
  assert.match(page.html, /data-turn="first" open/);
  assert.doesNotMatch(page.html, /data-turn="last" open/);
  assert.ok(page.html.indexOf('data-turn="last"') < page.html.indexOf('data-turn="first"'));
  assert.equal(data.conversations[0].turns[0].id, 'first');
  assert.match(activityPage(data, '#agents/chats?thread=missing', store()).html, /没有这条对话/);
});

test('Marks persist by project, thread, turn and part, even if IDs contain delimiters', () => {
  const storage = store();
  const data = fixture();
  data.project.id = 'one:two';
  data.conversations[0].id = 'three';
  updateMark(storage, 'one:two', 'three', 'first', 'reply', {note: '再次核对'});
  updateMark(storage, 'one:two', 'three', 'first', 'reply', {star: true});
  updateMark(storage, 'one:two', 'three', 'first', 'request', {star: true});
  updateMark(storage, 'one:two', 'three', '', 'thread', {star: true});
  updateMark(storage, 'one', 'two:three', 'first', 'reply', {note: '不应出现'});
  const load = () => activityPage(data, '#agents/chats?view=marks', storage);
  const {html, view} = load();
  assert.equal(view.marks.get('three').size, 3);
  assert.match(html, /thread=three&amp;view=marks&amp;turn=first&amp;part=reply/);
  assert.match(html, /再次核对/);
  assert.doesNotMatch(html, /不应出现/);
  updateMark(storage, 'one:two', 'three', 'first', 'reply', {star: false});
  assert.match(load().html, /再次核对/);
  updateMark(storage, 'one:two', 'three', 'first', 'reply', {note: ''});
  assert.equal(load().view.marks.get('three').size, 2);
  data.project.id = 'one';
  assert.equal(load().view.marks.get('three').size, 0);
});

test('Corrupt or unavailable storage preserves the imported reader and prevents an overwrite', () => {
  const storage = {getItem: () => '{', setItem: () => assert.fail('unexpected overwrite')};
  for (const value of [storage, null]) {
    const {html} = activityPage(fixture(), '#agents/chats?thread=thread', value);
    assert.match(html, /本地标记无法读取/);
    assert.match(html, /data-turn="first"/);
    assert.throws(() => updateMark(value, 'local', 'thread', 'first', 'request', {star: true}));
  }
});

test('Topology handles a child before its parent, missing parents, cycles and deep chains once each', () => {
  const data = fixture();
  data.agents.push({id: 'orphan', parent_id: 'missing'}, {id: 'loop', parent_id: 'loop'},
    {id: 'a', parent_id: 'b'}, {id: 'b', parent_id: 'a'});
  for (let n = 0; n < 11000; n++) data.agents.push({id: 'n' + n, parent_id: n ? 'n' + (n - 1) : 'child'});
  const {html} = activityPage(data, '#agents');
  assert.ok(html.indexOf('data-agent="parent"') < html.indexOf('data-agent="child"'));
  assert.equal(html.match(/data-agent=/g).length, data.agents.length);
  assert.match(html, /上级未导入/);
  assert.match(html, /1 项任务 · 1 个对话/);
});

test('Observer and brief use recorded status, task progress and local conversation links', () => {
  const data = fixture();
  const read = route => activityPage(data, route).html;
  assert.match(read('#agents/observer?agent=child'), /data-agent="child" data-aim/);
  assert.match(read('#agents/observer'), /max="3" value="2"/);
  assert.match(read('#agents/observer/brief'), /等待中 1 · 受阻 0/);
  for (const route of ['#agents/observer', '#agents/observer/brief']) {
    assert.match(read(route), /href="#agents\/chats\?thread=thread"/);
    assert.match(read(route), /href="#\/step"/);
  }
});

test('Failed runs and missing originals are not presented as current successful work', () => {
  const data = fixture();
  data.agents[0].status = 'failed';
  data.tasks[0].status = 'failed';
  data.conversations[0].turns[0].status = 'failed';
  const storage = store();
  updateMark(storage, 'local', 'thread', 'removed', 'reply', {note: '保留批注'});
  assert.match(activityPage(data, '#agents/observer/brief', storage).html, /失败 1/);
  assert.match(activityPage(data, '#agents/chats?view=marks', storage).html, /快照未包含原消息/);
  const {html} = activityPage(data, '#agents/chats?thread=thread&turn=removed', storage);
  assert.match(html, /data-status="failed"/);
  assert.doesNotMatch(html, /data-turn="[^"]+" open/);
});

test('Imported strings and local notes cannot create HTML, remote URLs or actions', () => {
  const data = fixture();
  const input = '"><img src=x onerror="oops"><script>oops</script>[link](javascript:alert(1))';
  const storage = store();
  data.project.title = input;
  Object.assign(data.agents[1], {id: input, role: input, status: 'constructor', title: input, summary: input});
  Object.assign(data.conversations[0], {id: input, title: input, goal: {text: input}});
  data.conversations[0].turns[0].id = input;
  data.tasks[0].title = input;
  updateMark(storage, 'local', input, input, 'reply', {note: input});
  for (const route of ['#agents', '#agents/chats', '#agents/chats?thread=' + encodeURIComponent(input),
    '#agents/chats?view=marks', '#agents/observer', '#agents/observer/brief']) {
    const {html} = activityPage(data, route, storage);
    assert.doesNotMatch(html + message(input), /<(?:img|script|iframe|object)\b|href="(?!#agents|#\/step")/i);
    assert.match(html, /&lt;img/);
  }
});
