"""In-place annotations for authorized, script-enabled HTML reading copies only."""

import re
from base64 import b64encode
from hashlib import sha256


_BRIDGE = r"""
<style id="ww-notes-style">
@media screen {
  ::highlight(ww-note-yellow) { background-color: #ffe37e99; }
  ::highlight(ww-note-mint) { background-color: #94e3b799; }
  ::highlight(ww-note-blue) { background-color: #9ccfff99; }
  ::highlight(ww-note-pink) { background-color: #ffb5cc99; }
  ::highlight(ww-note-comment) { text-decoration: underline dotted #21675c; }
  ::highlight(ww-note-focus) { text-decoration: underline solid #11685a; }
}
</style>
<script id="ww-notes-bridge">
document.addEventListener('DOMContentLoaded', () => {
  if (parent === window) return;
  const {port1:port, port2} = new MessageChannel();
  const colors = {yellow:'#ffe37e', mint:'#94e3b7', blue:'#9ccfff', pink:'#ffb5cc'};
  const names = {yellow:'黄色', mint:'绿色', blue:'蓝色', pink:'粉色'};
  const ignore = 'script,style,noscript,template,nav,dialog,button,input,select,textarea,svg,canvas,annotation,' +
    '[hidden],[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),.ww-outline,.ww-strip,' +
    '.readnav,[data-ww-notes-ui]';
  const block = 'address,article,aside,blockquote,caption,dd,details,div,dt,figcaption,footer,h1,h2,h3,h4,h5,h6,' +
    'header,li,main,p,pre,section,summary,td,th';
  let index, items = [], ranges = [], enabled = false;

  // Logical text offsets are UTF-16 units, independent of wraps, zoom, TOC and open state.
  // Each run points to the exact original text node. No splitting or wrapping authored DOM.
  function textIndex() {
    if (index) return index;
    const runs = [];
    let text = '', lastBlock, separator = '';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        if (node.matches(ignore)) return NodeFilter.FILTER_REJECT;
        return node.tagName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    for (let node; (node = walker.nextNode());) {
      if (node.nodeType !== Node.TEXT_NODE) { separator = '\n'; continue; }
      const section = node.parentElement.closest(block);
      let last = 0;
      for (const match of node.data.matchAll(/\S+/gu)) {
        if (text) text += section !== lastBlock ? '\n' : separator || (match.index > last ? ' ' : '');
        runs.push({node, offset:match.index, start:text.length, end:text.length + match[0].length});
        text += match[0];
        lastBlock = section;
        last = match.index + match[0].length;
        separator = '';
      }
      if (last < node.length) separator ||= ' ';
    }
    return index = {text,runs};
  }

  function firstRun(runs, matches) {
    let lo = 0, hi = runs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (matches(runs[mid])) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  function excerpt(range) {
    const {text,runs} = textIndex();
    const a = runs[firstRun(runs, r => range.comparePoint(r.node, r.offset + r.end - r.start) >= 0)];
    const b = runs[firstRun(runs, r => range.comparePoint(r.node, r.offset) > 0) - 1];
    if (!a || !b) return null;
    let start = a.start, end = b.end;
    if (a.node === range.startContainer) start += Math.max(0, range.startOffset - a.offset);
    if (b.node === range.endContainer) end = Math.min(end, b.start + range.endOffset - b.offset);
    // An endpoint at a word boundary may include only its separating space.
    if (start >= end) return null;
    if (/[\uDC00-\uDFFF]/.test(text[start])) start--;
    if (/[\uD800-\uDBFF]/.test(text[end - 1])) end++;
    const raw = text.slice(start,end);
    const quote = raw.trim();
    if (!quote) return null;
    start += raw.length - raw.trimStart().length;
    end = start + quote.length;
    return {
      position:start, quote,
      prefix:text.slice(Math.max(0,start - 96),start).replace(/^[\uDC00-\uDFFF]/,''),
      suffix:text.slice(end,end + 96).replace(/[\uD800-\uDBFF]$/,'')
    };
  }

  // Prefer matching context over proximity when paragraphs move or repeat.
  function findRange({quote, prefix = '', suffix = '', position = -1}) {
    if (!quote) return null;
    const {text,runs} = textIndex();
    let start = -1, best = -1, distance = Infinity;
    const exact = position >= prefix.length &&
      text.startsWith(prefix + quote + suffix, position - prefix.length);
    for (let i = exact ? position : text.indexOf(quote); i >= 0; i = text.indexOf(quote,i + 1)) {
      let left = 0, right = 0;
      while (left < prefix.length && prefix[prefix.length - 1 - left] === text[i - 1 - left]) left++;
      while (right < suffix.length && suffix[right] === text[i + quote.length + right]) right++;
      const score = left + right, delta = Math.abs(position - i);
      if (score > best || (score === best && delta < distance)) {
        start = i; best = score; distance = delta;
        if (!delta && score === prefix.length + suffix.length) break;
      }
    }
    if (start < 0) return null;
    const end = start + quote.length;
    const a = runs[firstRun(runs,r => r.end > start)];
    const b = runs[firstRun(runs,r => r.end >= end)];
    if (!a || !b || start < a.start || end <= b.start) return null;
    const range = document.createRange();
    range.setStart(a.node, a.offset + start - a.start);
    range.setEnd(b.node, b.offset + end - b.start);
    return range;
  }

  const native = !!(window.CSS?.highlights && window.Highlight);
  const ui = document.createElement('div');
  ui.dataset.wwNotesUi = '';
  ui.id = 'ww-notes-toolbar';
  const shadow = ui.attachShadow({mode:'open'});
  shadow.innerHTML = `
    <style>
      :host { all:initial; position:fixed; inset:0; z-index:2147483646; pointer-events:none; display:block }
      [hidden] { display:none !important }
      .bar {
        position:absolute; display:flex; align-items:center; pointer-events:auto; flex-wrap:wrap;
        box-sizing:border-box; max-width:calc(100% - 12px); padding:4px; border:1px solid #cbdcd5;
        border-radius:13px; background:#fffefa; color:#194d42; box-shadow:0 4px 17px #103c3528;
        font:600 14px/1.4 system-ui,sans-serif; user-select:none; -webkit-user-select:none;
      }
      button {
        display:grid; place-items:center; border:0; border-radius:8px; height:36px; min-width:36px;
        font:inherit; color:inherit; background:none; padding:0 6px; cursor:pointer; touch-action:manipulation;
      }
      button:hover { background:#e5f0eb }
      button:focus-visible { outline:2px solid #146859; outline-offset:-2px }
      button[data-color]::after {
        content:''; width:21px; height:21px; background:var(--swatch); border-radius:50%;
        border:1px solid #173e3326;
      }
      button[data-kind=comment] { padding-inline:10px; margin-left:4px; background:#e1f1ea }
      button[data-close] { font:20px/1 system-ui; color:#536a60 }
      [role=status]:not(:empty) { padding-inline:8px }
      .paint { position:absolute; opacity:.5; pointer-events:none }
      @media (pointer:coarse) { button { min-width:42px; height:42px } }
      @media print { :host { display:none !important } }
    </style>
    <div class="layer"></div>
    <div class="bar" role="group" aria-label="选文标记" hidden>
      <span role="status"></span>
      <button type="button" data-kind="comment">批注</button>
      <button type="button" data-close aria-label="关闭标记菜单">×</button>
    </div>`;
  const bar = shadow.querySelector('.bar');
  const layer = shadow.querySelector('.layer');
  const status = bar.querySelector('[role=status]');
  const comment = bar.querySelector('[data-kind=comment]');
  for (const [color,value] of Object.entries(colors)) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.dataset.color = color;
    swatch.dataset.kind = 'highlight';
    swatch.title = names[color] + '高亮';
    swatch.setAttribute('aria-label',swatch.title);
    swatch.style.setProperty('--swatch',value);
    bar.insertBefore(swatch,comment);
  }

  // Older webviews get inert viewport overlays instead of mutations to the report.
  let focused, focusTimer;
  function paint() {
    if (!native) {
      layer.replaceChildren();
      for (const {item,range,color} of ranges) {
        for (const rect of range.getClientRects()) {
          if (rect.bottom < 0 || rect.top > innerHeight || !rect.width || !rect.height) continue;
          const box = document.createElement('i');
          box.className = 'paint';
          Object.assign(box.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',
            height:rect.height+'px',background:colors[color],
            borderBottom:focused === item.id ? '2px solid #146859' : item.kind === 'comment' ? '2px dotted #146859' : ''});
          layer.append(box);
        }
      }
      return;
    }
    function group(key, matches) {
      const name = 'ww-note-' + key;
      const highlight = new Highlight();
      for (const entry of ranges) if (matches(entry)) highlight.add(entry.range);
      if (highlight.size) CSS.highlights.set(name,highlight);
      else CSS.highlights.delete(name);
    }
    for (const key of Object.keys(colors)) group(key,entry => entry.color === key);
    group('comment',entry => entry.item.kind === 'comment');
    group('focus',entry => entry.item.id === focused);
  }
  function redraw() {
    ranges = [];
    for (const item of items) {
      const range = findRange(item);
      if (range) ranges.push({item,range,color:Object.hasOwn(colors,item.color) ? item.color : 'yellow'});
    }
    paint();
  }
  function locate(id) {
    const result = found => port.postMessage({type:'located',id,found});
    if (!index && items.length) redraw();
    const range = ranges.find(entry => entry.item.id === id)?.range;
    if (!range) return result(false);
    for (const node of [range.startContainer,range.endContainer]) {
      for (let el = node.parentElement; el; el = el.parentElement) {
        if (el.tagName === 'DETAILS') el.open = true;
      }
    }
    range.startContainer.parentElement.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    const first = [...range.getClientRects()].find(rect => rect.width && rect.height);
    if (!first) return result(false);
    if (first.top < 55 || first.bottom > innerHeight - 10)
      scrollBy({top:first.top - innerHeight / 3,behavior:'instant'});
    const visible = [...range.getClientRects()].some(rect => rect.width && rect.height &&
      rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth);
    if (visible) {
      focused = id;
      paint();
      clearTimeout(focusTimer);
      focusTimer = setTimeout(() => { focused = null; paint(); },1800);
    }
    result(visible);
  }

  let selection, dragging = false, pending;
  function dismiss() { selection = null; bar.hidden = true; }
  function positionBar() {
    if (!selection) return;
    const rect = [...selection.range.getClientRects()].find(r => r.width && r.height &&
      r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth);
    bar.hidden = !rect;
    if (!rect) return;
    const {width,height} = bar.getBoundingClientRect();
    const left = (rect.left + rect.right - width) / 2;
    const above = rect.top - height - 9;
    const top = above >= 6 ? above : Math.min(innerHeight - height - 6,rect.bottom + 9);
    bar.style.left = Math.max(6,Math.min(left,ui.clientWidth - width - 6)) + 'px';
    bar.style.top = Math.max(6,top) + 'px';
  }
  function reflow() {
    if (pending || (!selection && native)) return;
    pending = requestAnimationFrame(() => {
      pending = null;
      positionBar();
      if (!native) paint();
    });
  }
  function inspectSelection() {
    if (dragging || shadow.activeElement) return;
    const current = getSelection();
    if (!current?.rangeCount || current.isCollapsed) return dismiss();
    const range = current.getRangeAt(0);
    if ([range.startContainer,range.endContainer].some(node =>
      (node.parentElement && node.parentElement.closest(ignore)) || node.closest?.(ignore))) return dismiss();
    // DOM ranges include the invisible contents of intervening closed sections.
    // Avoid silently quoting text the reader did not see and select.
    const crossesFold = range.startContainer !== range.endContainer &&
      [...document.querySelectorAll('details:not([open])')].some(d => range.intersectsNode(d) &&
        !d.querySelector(':scope > summary')?.contains(range.endContainer));
    const anchor = crossesFold ? null : excerpt(range);
    if (!anchor && !crossesFold) return dismiss();
    const tooLong = anchor?.quote.length > 10000 && [...anchor.quote].length > 10000;
    status.textContent = crossesFold ? '请先展开选区中的折叠章节' : tooLong ? '请将选文缩短至一万字以内' : '';
    selection = {range:range.cloneRange(),anchor:tooLong ? null : anchor};
    for (const button of bar.querySelectorAll('[data-kind]')) button.hidden = !selection.anchor;
    positionBar();
  }
  bar.addEventListener('mousedown',e => e.preventDefault());
  bar.addEventListener('click',e => {
    const button = e.target.closest('button');
    if (!button || !selection) return;
    if (button.dataset.kind && selection.anchor) {
      port.postMessage({type:'create',kind:button.dataset.kind,color:button.dataset.color || 'yellow',
        ...selection.anchor});
    }
    dismiss();
    getSelection().removeAllRanges();
  });

  function enable() {
    enabled = true;
    document.body.append(ui);
    document.addEventListener('selectionchange',inspectSelection);
    let openMark;
    document.addEventListener('pointerdown',e => {
      clearTimeout(openMark);
      if (e.target === ui) return;
      dragging = true;
      dismiss();
    },true);
    const done = () => {
      if (!dragging) return;
      dragging = false;
      requestAnimationFrame(inspectSelection);
    };
    addEventListener('pointerup',done,true);
    addEventListener('pointercancel',done,true);
    addEventListener('keydown',e => {
      if (bar.hidden || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss();
        getSelection().removeAllRanges();
      } else if (e.key === 'Tab' && !shadow.activeElement && !e.shiftKey) {
        e.preventDefault();
        bar.querySelector('button:not([hidden])').focus({preventScroll:true});
      }
    },true);
    document.addEventListener('click',e => {
      if (e.defaultPrevented || e.target === ui || !getSelection()?.isCollapsed ||
          e.target.closest('a,summary,img,video,audio,[role=button],' + ignore)) return;
      const hit = ranges.find(({range}) => [...range.getClientRects()].some(r =>
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom));
      // A second click starts word selection. Keep its target still until the gesture resolves.
      if (hit && e.detail <= 1) openMark = setTimeout(() => {
        if (!dragging && getSelection()?.isCollapsed) port.postMessage({type:'select',id:hit.item.id});
      },230);
    });
    addEventListener('scroll',reflow,{passive:true,capture:true});
    addEventListener('resize',reflow);
    document.addEventListener('toggle',reflow,true);
    new ResizeObserver(reflow).observe(document.body);
    let dirty;
    new MutationObserver(records => {
      if (records.every(r => r.target.parentElement?.closest(ignore) || r.target.closest?.(ignore))) return;
      index = null;
      if (dirty || !items.length) return;
      dirty = requestAnimationFrame(() => { dirty = null; redraw(); });
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
  }
  port.onmessage = ({data}) => {
    if (data?.type === 'marks' && Array.isArray(data.items)) {
      if (!enabled) enable();
      items = data.items.filter(item => typeof item?.quote === 'string' && item.quote);
      redraw();
    } else if (data?.type === 'locate') locate(data.id);
  };
  parent.postMessage({type:'ww-notes-ready',path:location.pathname},location.origin,[port2]);
}, {once:true});
</script>
""".encode("utf-8")


# Passive documents get exactly this script hash, never arbitrary inline JavaScript.
_CODE = _BRIDGE.split(b'<script id="ww-notes-bridge">', 1)[1].rsplit(b'</script>', 1)[0]
BRIDGE_SOURCE = "'sha256-" + b64encode(sha256(_CODE).digest()).decode('ascii') + "'"


def decorate_annotations(payload: bytes) -> bytes:
    """Attach once to a reading copy. Leave authored bytes, scripts and CSP intact."""
    if b'id="ww-notes-bridge"' in payload:
        return payload
    head = re.search(rb'</head\s*>', payload, re.IGNORECASE)
    offset = head.start() if head else len(payload)
    return payload[:offset] + _BRIDGE + payload[offset:]
