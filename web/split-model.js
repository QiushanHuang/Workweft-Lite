import {projectId, validProject} from './scope.js';
// Leaves have stable slots. Reordering never moves an iframe in the DOM.
export const limit = 4;
export const gap = 10;
export const leaf = (id, route, project=projectId) => ({id,route,project});
export const pair = (axis,a,b,ratio=.5) => ({axis,a,b,ratio});
export const leaves = t => t.axis ? [...leaves(t.a),...leaves(t.b)] : [t];
export const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
export const validRoute = s => typeof s === 'string' && s.length <= 4096 &&
  /^#(?:\/|(?:projects|research|library|devices?|history|agents)(?:[/?]|$))/.test(s) &&
  !/[\x00-\x20\x7f\\]/.test(s);

export function label(route) {
  for (const [prefix,name] of [
    ['#projects','项目'],['#research','研究与证据'],['#library','资料库'],
    ['#device','设备与连接'],['#history','历史任务'],['#agents/chats','项目对话'],
    ['#agents/observer','Agent 观察'],['#agents','Agent 拓扑']
  ]) if (route.startsWith(prefix)) return name;
  return '任务总览';
}

export function nextLeaf(tree,project=projectId) {
  const list = leaves(tree);
  const id = [1,2,3,4].find(n => !list.some(p => p.id === n));
  if (!id) return null;
  const route = ['#projects','#/','#devices','#agents/chats','#research']
    .find(r => !list.some(p => label(p.route) === label(r)));
  return leaf(id,route,project);
}

export function preset(mode,route) {
  let tree = leaf(1,validRoute(route) ? route : '#projects');
  const other = nextLeaf(tree);
  tree = pair(mode === 'down' ? 'y' : 'x',tree,other);
  if (mode === 'mix' || mode === 'grid') {
    tree.b = pair('y',other,nextLeaf(tree));
    if (mode === 'grid') tree.a = pair('y',tree.a,nextLeaf(tree));
  }
  return tree;
}

export function parentOf(t,target) {
  if (!t.axis) return null;
  if (t.a === target || t.b === target) return t;
  return parentOf(t.a,target) || parentOf(t.b,target);
}

export function replace(t,old,node) {
  if (t === old) return node;
  const p = parentOf(t,old);
  if (p) p[p.a === old ? 'a' : 'b'] = node;
  return t;
}

// URLs contain only the layout and existing internal hash routes, never document contents.
export function serialize(tree,active,zoom) {
  const params = new URLSearchParams();
  function write(t) {
    if (!t.axis) {
      params.set('p'+t.id,t.route.slice(1));
      if(t.project)params.set('project'+t.id,t.project);
      return String(t.id);
    }
    return t.axis+Math.round(t.ratio*10000)+','+write(t.a)+','+write(t.b);
  }
  params.set('layout',write(tree));
  params.set('active',active.id);
  if (zoom) params.set('focus','1');
  return '#'+params;
}

export function deserialize(hash) {
  if (!hash || hash.length>50000) return null;
  const params = new URLSearchParams(hash.slice(1));
  const tokens = (params.get('layout') || '').split(',');
  if (tokens.length > 2*limit-1) return null;
  const used = new Map();
  function read() {
    const value = tokens.shift() || '';
    if (/^[1-4]$/.test(value)) {
      const route = '#'+(params.get('p'+value) || '');
      if (used.has(value) || !validRoute(route)) return null;
      const ids=params.getAll('project'+value);
      if(ids.length>1 || (ids.length&&!validProject(ids[0])))return null;
      const t = leaf(Number(value),route,ids[0]);
      used.set(value,t);
      return t;
    }
    if (!/^[xy][0-9]{1,4}$/.test(value)) return null;
    const a = read(), b = read();
    const ratio = Number(value.slice(1))/10000;
    return a && b && ratio>0 && ratio<1 ? pair(value[0],a,b,ratio) : null;
  }
  const tree = read();
  if (!tree?.axis || tokens.length) return null;
  return {tree,active: used.get(params.get('active')) || leaves(tree)[0],zoom:params.get('focus')==='1'};
}

// Minimums are accumulated bottom up. A small window constrains the rendered size
// without overwriting the preferred ratio. Overflow is confined to the desk.
export function measure(t,minWidth=306,minHeight=210) {
  if (!t.axis) return {w:minWidth,h:minHeight};
  const a = measure(t.a,minWidth,minHeight), b = measure(t.b,minWidth,minHeight);
  return {a,b,w:t.axis==='x' ? a.w+b.w+gap : Math.max(a.w,b.w),
              h:t.axis==='y' ? a.h+b.h+gap : Math.max(a.h,b.h)};
}
export function layout(t,min,rect,place) {
  if (!t.axis) return place(t,rect);
  const x = t.axis==='x', key = x ? 'w':'h', pos = t.axis;
  const span = rect[key]-gap;
  const low = min.a[key], high = span-min.b[key];
  const size = clamp(Math.round(span*t.ratio),low,high);
  const start = rect[pos]+size;
  place(t,{...rect,[pos]:start,[key]:gap},{span,low,high,size});
  layout(t.a,min.a,{...rect,[key]:size},place);
  layout(t.b,min.b,{...rect,[key]:span-size,[pos]:start+gap},place);
}
