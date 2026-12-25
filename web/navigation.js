import {scopedKey} from './scope.js';
import {safe} from './format.js';

const PREFS_KEY = scopedKey('workweft-lite.public.ui-prefs.v1');
const DEFAULT_PREFS = Object.freeze({
  density: 'compact',
  focusMode: 'immersive',
  fignestList: 'text',
  matrixLayout: 'pair',
  matrixScale: 'compact',
  researchOverview: 'collapsed',
});
const VALID_PREFS = {
  density: new Set(['compact', 'standard']),
  focusMode: new Set(['immersive', 'topbar']),
  fignestList: new Set(['text', 'thumbs']),
  matrixLayout: new Set(['pair', 'single', 'auto']),
  matrixScale: new Set(['compact', 'normal', 'large']),
  researchOverview: new Set(['collapsed', 'expanded']),
};

export function normalizeUiPrefs(saved) {
  const result = {...DEFAULT_PREFS};
  if (saved && typeof saved === 'object') {
    for (const [key, allowed] of Object.entries(VALID_PREFS)) {
      if (allowed.has(saved[key])) result[key] = saved[key];
    }
  }
  return result;
}

export function getUiPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    return normalizeUiPrefs(saved);
  } catch { /* Browser storage is optional. */ }
  return {...DEFAULT_PREFS};
}

export function applyUiPrefs(prefs = getUiPrefs()) {
  const root = document.documentElement;
  root.dataset.density = prefs.density;
  root.dataset.focusMode = prefs.focusMode;
  root.dataset.fignestList = prefs.fignestList;
  root.dataset.matrixLayout = prefs.matrixLayout;
  root.dataset.matrixScale = prefs.matrixScale;
  root.dataset.researchOverview = prefs.researchOverview;
  for (const btn of document.querySelectorAll('[data-ui-pref]')) {
    const key = btn.dataset.uiPref;
    const val = btn.dataset.uiValue;
    btn.setAttribute('aria-pressed', String(prefs[key] === val));
  }
  return prefs;
}

export function syncUiPrefs(changes) {
  const current = getUiPrefs();
  const next = normalizeUiPrefs({...current, ...changes});
  if (Object.keys(current).every(key => current[key] === next[key])) return;
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* Optional cache. */ }
  applyUiPrefs(next);
  window.dispatchEvent(new CustomEvent('workweft-prefs', {detail:next}));
}

export function setUiPref(key, value) {
  if (!VALID_PREFS[key]?.has(value)) return getUiPrefs();
  syncUiPrefs({[key]:value});
  window.dispatchEvent(new CustomEvent('ww-edit-pref', {detail:{[key]:value}}));
  return getUiPrefs();
}

export function initUiPrefs(root = document) {
  const current = applyUiPrefs();
  root.addEventListener('click', event => {
    const btn = event.target.closest('[data-ui-pref]');
    if (!btn) return;
    setUiPref(btn.dataset.uiPref, btn.dataset.uiValue);
  });
  window.addEventListener('storage', event => {
    if (event.key === PREFS_KEY) {
      const next = applyUiPrefs();
      window.dispatchEvent(new CustomEvent('workweft-prefs', {detail: next}));
    }
  });
  return current;
}

export function scrollRegion(label, key = label) {
  return ' role="region" tabindex="0" aria-label="' + safe(label) + '" data-scroll-key="' + safe(key) + '"';
}

export function watchToolbar() {
  const top = document.querySelector('.top');
  if (!top) return;
  let lastHeight;
  const sync = () => {
    if(window.wwPane?.resizing)return;
    const hidden = getComputedStyle(top).display === 'none';
    const sticky = !hidden && getComputedStyle(top).position === 'sticky';
    const height = sticky ? Math.ceil(top.getBoundingClientRect().height) : 0;
    if(height!==lastHeight)document.documentElement.style.setProperty('--top-h', height + 'px');
    lastHeight=height;
  };
  new ResizeObserver(sync).observe(top);
  document.addEventListener('ww-resize-ended',sync);
  new MutationObserver(sync).observe(document.body, {attributes: true, attributeFilter: ['data-reader-immersive', 'data-reader-focus', 'data-research-focus', 'data-view']});
  sync();
}

// MWG navbar: single semantic <nav>, measurement-driven inline vs popover="auto" collapse
export function wireWorkspaceNav() {
  const header = document.querySelector('.site-header');
  const inner = header?.querySelector('.bar');
  const nav = document.querySelector('#workspace-navigation');
  const button = document.querySelector('.workspace-menu');
  if (!header || !inner || !nav || !button) return;

  const hasPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
  if (!hasPopover) {
    // Lightweight fallback for environments without native Popover API
    button.addEventListener('click', () => {
      if (header.classList.contains('is-wide')) return;
      const open = nav.classList.toggle(':popover-open');
      button.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('pointerdown', event => {
      if (!header.classList.contains('is-wide') && nav.classList.contains(':popover-open')
          && !nav.contains(event.target) && !button.contains(event.target)) {
        nav.classList.remove(':popover-open');
        button.setAttribute('aria-expanded', 'false');
      }
    });
  }

  let isWide = false;
  let lastCollapsedHeaderWidth = 0;
  let measureRaf = 0;

  const isMenuOpen = () => hasPopover ? nav.matches(':popover-open') : nav.classList.contains(':popover-open');

  function measure(force = false) {
    if (document.documentElement.hasAttribute('data-pane')) return;
    const headerWidth = Math.floor(header.getBoundingClientRect().width);
    if (!headerWidth) return;
    // MWG navbar: while collapsed, only remeasure when header width has grown (unless forced)
    if (!isWide && !force && headerWidth <= lastCollapsedHeaderWidth) return;

    const wasOpen = !isWide && isMenuOpen();
    header.classList.add('is-measuring');
    if (wasOpen && hasPopover) {
      try { nav.hidePopover(); } catch { /* Already closed */ }
    }
    nav.removeAttribute('popover');
    header.classList.add('is-wide');

    const fits = inner.scrollWidth <= inner.clientWidth + 1;
    isWide = fits;

    if (fits) {
      header.classList.add('is-wide');
      nav.removeAttribute('popover');
      nav.classList.remove(':popover-open');
      button.setAttribute('aria-expanded', 'false');
      lastCollapsedHeaderWidth = 0;
    } else {
      header.classList.remove('is-wide');
      nav.setAttribute('popover', 'auto');
      lastCollapsedHeaderWidth = headerWidth;
      if (wasOpen) {
        if (hasPopover) {
          try { nav.showPopover(); } catch { /* Ignore if detached */ }
        } else {
          nav.classList.add(':popover-open');
        }
      }
    }

    cancelAnimationFrame(measureRaf);
    measureRaf = requestAnimationFrame(() => header.classList.remove('is-measuring'));
  }

  if (hasPopover) {
    nav.addEventListener('toggle', event => {
      button.setAttribute('aria-expanded', String(event.newState === 'open'));
    });
  }

  nav.addEventListener('click', event => {
    if (!event.target.closest('a[href]')) return;
    if (hasPopover && nav.matches(':popover-open')) {
      try { nav.hidePopover(); } catch { /* Already closed */ }
    } else if (!hasPopover) {
      nav.classList.remove(':popover-open');
      button.setAttribute('aria-expanded', 'false');
    }
  });

  if(document.documentElement.hasAttribute('data-pane'))return;
  const ro = new ResizeObserver(() => measure(false));
  ro.observe(header);
  ro.observe(nav);
  window.addEventListener('ww-nav-changed', () => measure(true));
  window.addEventListener('workweft-prefs', () => measure(true));
  if (document.fonts?.ready) document.fonts.ready.then(() => measure(true));
  measure(true);
}

// MWG animate-to-from-top-layer discrete display transition probe & exit helper
let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
}

export async function closeTopLayer(element) {
  if (!element) return;
  if (element.tagName === 'DIALOG' && !element.open) return;
  if (!supportsTopLayerExit()) {
    element.setAttribute('data-closing', '');
    const animations = element.getAnimations?.({ subtree: true }) || [];
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map(a => a.finished)),
        new Promise(r => setTimeout(r, 300)),
      ]);
    }
    if (!element.hasAttribute('data-closing')) return;
    element.removeAttribute('data-closing');
  }
  if (typeof element.close === 'function' && element.open) element.close();
  else if (typeof element.hidePopover === 'function') element.hidePopover();
}

// MWG light-dismiss-a-dialog + declarative-dialog-popover-control fallbacks
const wiredDialogs = new WeakSet();
export function wireDialogDismiss(dialog) {
  if (!dialog || wiredDialogs.has(dialog)) return;
  wiredDialogs.add(dialog);

  dialog.addEventListener('cancel', event => {
    if (!supportsTopLayerExit()) {
      event.preventDefault();
      void closeTopLayer(dialog);
    }
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside = rect.top <= event.clientY && event.clientY <= rect.top + rect.height
        && rect.left <= event.clientX && event.clientX <= rect.left + rect.width;
      if (!inside) void closeTopLayer(dialog);
    });
  }

  dialog.addEventListener('click', event => {
    const closeBtn = event.target.closest('[data-dialog-close], [command="close"]');
    if (!closeBtn || !dialog.contains(closeBtn)) return;
    if (!('commandForElement' in HTMLButtonElement.prototype) || closeBtn.hasAttribute('data-dialog-close')) {
      event.preventDefault();
      void closeTopLayer(dialog);
    }
  });
}

// The WebKit document can be clamped to y=0 while old children are detached.
// Snapshot *immediately before* replacing content, never when starting a request.
const disclosures = 'details[data-persist], details[data-job]';
const regions = '[data-scroll-key],.table-scroll,.core-grid,.fleet,.ms-grid-scroll,.nl-table-wrap,.nl-scroll,.mk-sheet,.cx-history,.scroll';
const anchors = '[data-reading-anchor],.device-card[data-id],[data-ww-item],.nl-columns,[data-axial-module],.nl-time';
const anchorKey = el => el.dataset.readingAnchor || (el.dataset.id && 'device:'+el.dataset.id)
  || (el.dataset.wwItem && 'module:'+el.dataset.wwItem)
  || (el.hasAttribute('data-axial-module')?'axial':el.classList[0]);
const detailKey = el => el.dataset.persist || (el.dataset.device || '')+':'+el.dataset.job;

function scrollRegions(root) {
  const counts = new Map();
  return [...root.querySelectorAll(regions)].map(el => {
    if (el.dataset.scrollKey) return ['key:'+el.dataset.scrollKey,el];
    const parent = el.closest('[data-ww-item]');
    const group = (parent?.dataset.wwItem || '')+':'+el.classList[0];
    const n = counts.get(group) || 0;
    counts.set(group,n+1);
    return [group+':'+n,el];
  });
}

export function readingPosition(root, viewport=false) {
  const expanded = [...root.querySelectorAll(disclosures)].map(el=>[detailKey(el),el.open]);
  const offsets = scrollRegions(root).map(([key,el])=>[key,el.scrollLeft,el.scrollTop]);
  const state = {expanded,offsets};
  if (!viewport) return state;
  state.y=window.scrollY;
  state.x=window.scrollX;
  if (state.y>0) {
    let best=Infinity;
    for (const el of root.querySelectorAll(anchors)) {
      const box=el.getBoundingClientRect();
      if (box.bottom<=64 || box.top>=innerHeight || !box.height) continue;
      const distance=Math.abs(box.top-80);
      if (distance<best) {
        state.anchor=anchorKey(el);
        state.top=box.top;
        best=distance;
      }
    }
  }
  return state;
}

export function restorePosition(root,state) {
  const expanded=new Map(state.expanded);
  for (const el of root.querySelectorAll(disclosures)) {
    const open=expanded.get(detailKey(el));
    if (open!=null && el.open!==open) el.open=open;
  }
  const offsets=new Map(state.offsets.map(([key,x,y])=>[key,[x,y]]));
  for (const [key,el] of scrollRegions(root)) {
    const offset=offsets.get(key);
    if (offset && (offset[0]!==el.scrollLeft || offset[1]!==el.scrollTop))
      el.scrollTo({left:offset[0],top:offset[1],behavior:'instant'});
  }
  if (!Number.isFinite(state.y)) return;
  let top=state.y;
  if (state.anchor) {
    const anchor=[...root.querySelectorAll(anchors)].find(el=>anchorKey(el)===state.anchor);
    if (anchor?.getClientRects().length) top=window.scrollY+anchor.getBoundingClientRect().top-state.top;
  }
  if (Math.abs(window.scrollY-top)>=.5 || window.scrollX!==state.x)
    window.scrollTo({left:state.x,top,behavior:'instant'});
}

export function rememberReadingState(root,{viewport=root.id==='main'}={}) {
  const state=readingPosition(root,viewport);
  const focusables = 'a[href], button, input, select, summary, [data-scroll-key], canvas[tabindex], [data-pick]';
  const focusKey = el => {
    if (el.tagName === 'SUMMARY') return el.parentElement.matches(disclosures) ? detailKey(el.parentElement) : null;
    return el.id || el.dataset.uiFocus || el.dataset.scrollKey || el.dataset.role || el.dataset.page
      || el.dataset.pick || el.dataset.indexField || el.getAttribute('href') || el.getAttribute('name');
  };
  const current=root.activeElement || document.activeElement;
  const active=root.contains(current) ? current : null;
  const focused = active?.matches(focusables) ? focusKey(active) : null;
  const rowKey = el => {
    const row=el.closest('tr[data-queue-job],tr[data-receipt]');
    return row?.dataset.queueJob || row?.dataset.receipt;
  };
  const row=focused && rowKey(active);
  const region=row && active.closest('[data-scroll-key]')?.dataset.scrollKey;
  return () => {
    if (!root.isConnected) return;
    restorePosition(root,state);
    if (focused && (!active.isConnected || (row && (rowKey(active)!==row || focusKey(active)!==focused)))) {
      const next = [...root.querySelectorAll(focusables)].find(el =>
        el.tagName === active.tagName && focusKey(el) === focused && (!row || rowKey(el)===row)
          && !el.disabled && el.getClientRects().length);
      const fallback = !next && region ? [...root.querySelectorAll('[data-scroll-key]')].find(el=>el.dataset.scrollKey===region) : null;
      (next||fallback)?.focus({preventScroll:true});
    }
  };
}

// Each matrix has one Tab stop. Arrow keys follow the displayed cells.
export function matrixNavigation(main) {
  const positions = new Map();
  const cellSelector = '.matrix a.cell, .proj-matrix button[data-proj-cell]';
  const cellKey = cell => cell.hash || cell.dataset.projCell;
  function remember(cell) {
    const grid = cell.closest('table[data-grid]');
    if (!grid) return;
    const previous = [...grid.querySelectorAll(cellSelector)].find(el => el.tabIndex === 0);
    if (previous && previous !== cell) previous.tabIndex = -1;
    cell.tabIndex = 0;
    positions.set(grid.dataset.grid, cellKey(cell));
  }
  main.addEventListener('focusin', event => {
    if (event.target.matches(cellSelector)) remember(event.target);
  });
  main.addEventListener('keydown', event => {
    const cell = event.target;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || !cell.matches(cellSelector) || !cell.closest('table[data-grid]') || !event.key.startsWith('Arrow')) return;
    const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key);
    const forward = ['ArrowRight', 'ArrowDown'].includes(event.key);
    const box = cell.getBoundingClientRect();
    const [start, end, crossStart, crossEnd] = horizontal
      ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
    const candidates = [];
    for (const el of cell.closest('table').querySelectorAll(cellSelector)) {
      if (el === cell) continue;
      const rect = el.getBoundingClientRect();
      const gap = forward ? rect[start] - box[end] : box[start] - rect[end];
      if (gap < -0.5) continue;
      const aligned = rect[crossEnd] > box[crossStart] && rect[crossStart] < box[crossEnd];
      const offset = Math.abs(rect[crossEnd] + rect[crossStart] - box[crossEnd] - box[crossStart]) / 2;
      candidates.push({el, aligned, distance: gap + (aligned ? 0 : 2 * offset), offset});
    }
    candidates.sort((a, b) => Number(b.aligned) - Number(a.aligned) || a.distance - b.distance || a.offset - b.offset);
    if (candidates.length) {
      event.preventDefault();
      const next = candidates[0].el;
      next.focus({preventScroll: true});
      next.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }
  });
  return () => {
    for (const grid of main.querySelectorAll('table[data-grid]')) {
      const links = [...grid.querySelectorAll(cellSelector)];
      const active = links.find(link => cellKey(link) === positions.get(grid.dataset.grid)) || links[0];
      for (const link of links) link.tabIndex = link === active ? 0 : -1;
    }
  };
}

export function optionsMenu(button, menu, onOpen) {
  if (!button || !menu) return;
  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    button.removeAttribute('commandfor');
    button.removeAttribute('command');
    if (Object.hasOwn(HTMLElement.prototype, 'popover')) {
      button.setAttribute('popovertarget', menu.id);
    } else {
      menu.hidden = true;
      function toggle(open) {
        menu.hidden = !open;
        button.setAttribute('aria-expanded', String(open));
        if (open && onOpen) onOpen();
      }
      toggle(false);
      button.addEventListener('click', () => toggle(menu.hidden));
      document.addEventListener('pointerdown', e => {
        if (!menu.contains(e.target) && !button.contains(e.target)) toggle(false);
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !menu.hidden) { toggle(false); button.focus(); }
      });
    }
  }
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'open' && onOpen) onOpen();
  });
  function position() {
    if (CSS.supports('position-area', 'block-end span-inline-start')) return;
    const rect = button.getBoundingClientRect();
    menu.style.top = (rect.bottom + 6) + 'px';
    menu.style.right = Math.max(8, innerWidth - rect.right) + 'px';
  }
  button.addEventListener('click', () => {
    if (onOpen) onOpen();
    position();
  });
  window.addEventListener('resize', position);
}
