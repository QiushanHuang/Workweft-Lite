// Scope identifies the state directory and project. It is not an authentication token.
export const scope = globalThis.document?.querySelector('meta[name="ww-scope"]')?.content || '';
export const scopedKey = key => scope ? key + ':' + scope : key;
export function request(path, init={}) {
  const headers = new Headers(init.headers);
  if (scope) headers.set('X-Workweft-Scope', scope);
  return fetch(path, {...init, headers});
}
