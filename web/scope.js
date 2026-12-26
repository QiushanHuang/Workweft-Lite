// State scope isolates projects and the demo/file variants of the same ID.
const meta = name => globalThis.document?.querySelector('meta[name="' + name + '"]')?.content || '';
export const scope = meta('ww-scope');
export const projectId = meta('ww-project');
export const collection = meta('ww-collection');
export const scopedKey = key => scope ? key + ':' + scope : key;
export const validProject = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(id)
  && id !== 'constructor' && id !== 'prototype';
export function projectURL(id, hash='#projects', pane=location.pathname==='/pane/') {
  if(!validProject(id) || !hash.startsWith('#'))throw new Error('Invalid project route');
  const params=new URLSearchParams();
  if(pane)params.set('slot',new URLSearchParams(location.search).get('slot') || '1');
  params.set('project',id);
  return (pane?'/pane/?':'/?')+params+hash;
}
export function request(path, init={}, context={scope,projectId}) {
  const headers = new Headers(init.headers);
  if (collection) headers.set('X-Workweft-Collection', collection);
  if (context.scope) headers.set('X-Workweft-Scope', context.scope);
  if (context.projectId) headers.set('X-Workweft-Project', context.projectId);
  return fetch(path, {...init, headers});
}
