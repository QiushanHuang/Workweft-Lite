/**
 * Each row owns six tracks. A single, pair or trio can fill it without a
 * filler tile or a change to DOM, keyboard and screen-reader reading order.
 */
function fillRun(cards, columns, tier) {
  for (let start = 0; start < cards.length;) {
    const left = cards.length - start;
    // Four remaining items form two pairs, including the tail of 7, 10, ...
    const width = columns === 3 && left === 4 ? 2 : Math.min(columns, left);
    const row = cards.slice(start, start + width);
    const sameMatrix = width > 1 && row[0].shape && row.every(item => item.shape === row[0].shape);
    for (const entry of row) {
      entry[tier + 'Span'] = 6 / width;
      entry[tier + 'Align'] = sameMatrix ? 'stretch' : 'start';
    }
    start += width;
  }
}

export function planGroupSpans(items, mode = 'pair') {
  const layoutMode = mode === 'single' || mode === 'auto' ? mode : 'pair';
  const results = items.map(() => ({pairedSpan: 6, roomySpan: 6, pairedAlign: null, roomyAlign: null}));
  const run = [];
  let matrixRun = 0;
  function finishRun() {
    if (!run.length) return;
    fillRun(run, 2, 'paired');
    fillRun(run, layoutMode === 'pair' ? 2 : 3, 'roomy');
    run.length = 0;
  }
  items.forEach((item, index) => {
    const kind = item.kind || 'group';
    const columns = item.columns || 0;
    const rowCount = item.rows || 0;
    const entries = item.entries || 0;
    const supplement = kind === 'list' && index === items.length - 1 && matrixRun >= 2;
    const requested = Boolean(item.requestedWide);
    const full = layoutMode === 'single'
      ? true
      : layoutMode === 'pair'
        ? (requested || entries >= 10 || supplement)
        : (requested || columns >= 8 || entries >= 10 || supplement);
    if (full) {
      finishRun();
      results[index] = {pairedSpan: 6, roomySpan: 6, pairedAlign: null, roomyAlign: null};
    } else {
      const target = results[index];
      target.shape = kind === 'matrix' ? columns + 'x' + rowCount : null;
      run.push(target);
    }
    matrixRun = kind === 'matrix' ? matrixRun + 1 : 0;
  });
  finishRun();
  return results.map(({pairedSpan, roomySpan, pairedAlign, roomyAlign}) => ({
    pairedSpan, roomySpan, pairedAlign, roomyAlign,
  }));
}

export function layoutGroups(container, modeOverride = '') {
  if (!container) return;
  const cards = Array.from(container.children).filter(el => el.classList.contains('group'));
  const mode = modeOverride || container.dataset.matrixLayout
    || (typeof document !== 'undefined' ? document.documentElement.dataset.matrixLayout : '') || 'pair';
  const descriptors = cards.map(card => {
    const table = card.querySelector('table.matrix');
    const list = card.querySelector(':scope > .list');
    const kind = table ? 'matrix' : list ? 'list' : (card.dataset.kind || 'group');
    const columns = Math.max(0, (table?.tHead?.rows[0]?.cells.length || 1) - 1);
    const rows = table?.tBodies[0]?.rows.length || 0;
    const entries = list?.children.length || 0;
    const requestedWide = card.hasAttribute('data-layout-wide') && card.dataset.layoutWide !== 'false';
    return {card, table, kind, columns, rows, entries, requestedWide};
  });
  const spans = planGroupSpans(descriptors, mode);
  descriptors.forEach(({card, table, kind, columns, rows, entries}, index) => {
    const span = spans[index];
    card.dataset.layoutKind = kind;
    card.toggleAttribute('data-wide-table', columns > 6);
    card.toggleAttribute('data-long-table', rows > 12);
    card.toggleAttribute('data-long-list', entries >= 24);
    if (table) {
      table.style.setProperty('--matrix-cols', String(Math.max(1, columns)));
      // Keep the largest count on one line. Wide tables scroll inside the group.
      const digits = Math.max(5,...Array.from(table.querySelectorAll('.cell strong'),el=>el.textContent.length));
      table.style.setProperty('--matrix-floor', (4.75+columns*(digits*.49+.80))+'rem');
      table.style.setProperty('--matrix-floor-compact', (4+columns*(digits*.425+.5))+'rem');
    }
    card.style.setProperty('--paired-span', String(span.pairedSpan));
    card.style.setProperty('--roomy-span', String(span.roomySpan));
    if (span.pairedAlign) card.style.setProperty('--paired-align', span.pairedAlign);
    else card.style.removeProperty('--paired-align');
    if (span.roomyAlign) card.style.setProperty('--roomy-align', span.roomyAlign);
    else card.style.removeProperty('--roomy-align');
  });
  container.setAttribute('data-board-layout', '');
}

function separateMatrixRows(board) {
  const groups = board.querySelector(':scope > .groups');
  if (!groups) return;
  if (board.querySelector(':scope > .matrix-heading')) {
    const lead = document.createElement('div');
    lead.className = 'workspace-lead';
    while (board.firstChild !== groups) lead.append(board.firstChild);
    board.before(lead);
  }

  // Explanatory footnotes are outside the task cards and do not determine
  // the height of the equipment frame.
  if (groups.nextElementSibling) {
    const notes = document.createElement('div');
    notes.className = 'workspace-notes';
    while (groups.nextSibling) notes.append(groups.nextSibling);
    board.after(notes);
  }
  return groups;
}

/**
 * Expose an intro row and a work row to the desktop subgrid. The main and
 * aside landmarks stay in their original DOM positions on every route.
 */
export function layoutWorkspace(main, view, modeOverride = '') {
  if (!main?.parentElement) return;
  const layout = main.parentElement;
  let board = main.querySelector(':scope > .workspace-board');
  if (!board && (view === 'task' || view === 'device')) {
    const anchor = view === 'device'
      ? main.querySelector(':scope > .resource-board')
      : main.querySelector(':scope > .matrix-heading, :scope > .target-panel, :scope > .job-panel');
    if (anchor && anchor !== main.firstElementChild) {
      const intro = document.createElement('div');
      intro.className = 'workspace-intro';
      board = document.createElement('div');
      board.className = 'workspace-board';
      while (main.firstChild && main.firstChild !== anchor) intro.append(main.firstChild);
      while (main.firstChild) board.append(main.firstChild);
      main.append(intro, board);
    }
  }
  // Without a device rail the parent is block layout. Named subgrid rows
  // would collapse onto each other, covering task actions with the group.
  const aligned = !layout.classList.contains('lite-wide') && board && (view === 'task' || view === 'device');
  layout.classList.toggle('has-aligned-rail', Boolean(aligned));
  const boardGroups = board && view === 'task' && separateMatrixRows(board);
  layout.classList.toggle('has-task-frames', Boolean(boardGroups));
  for (const groups of main.querySelectorAll('.groups')) layoutGroups(groups, modeOverride);
  watchFleet(main);
}

// A rail may line up with a board, but the board never determines how much
// of a device can be read. Measure the un-stretched task content, not its grid
// track. A full-width shelf is the fallback for short work and narrow panes.
const fleetObservers=new WeakMap();

export function fleetPlacement({width,height,rem=16,hosts=0,clusters=0,rail='right',wide=false}) {
  if(rail==='hidden'||(!hosts&&!clusters))return 'hidden';
  // Two cluster counters fit side by side. Each host needs a title, four
  // gauges, and a footer. Include the headings and spacing in the estimate.
  const minimum=3+(clusters?2+Math.ceil(clusters/2)*4.6:0)+(hosts?2+hosts*6.6:0);
  if(rail==='below'||wide||width<62*rem||height<minimum*rem)return 'below';
  return 'side';
}

function watchFleet(main){
  const layout=main.parentElement;
  if(!globalThis.ResizeObserver)return;
  const fleet=layout.querySelector(':scope > #fleet');
  if(!fleet)return;
  let state=fleetObservers.get(main);
  if(!state){
    let frame=0;
    const schedule=()=>{
      if(frame)return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        const view=document.body.dataset.view;
        if(!['task','device','examples'].includes(view) || !main.isConnected){
          delete layout.dataset.fleetLayout;
          layout.removeAttribute('data-fleet-sticky');
          layout.removeAttribute('data-fleet-fit');
          return;
        }
        const deck=fleet.querySelector('.fleet-deck');
        if(!deck){
          delete layout.dataset.fleetLayout;
          layout.removeAttribute('data-fleet-sticky');
          layout.removeAttribute('data-fleet-fit');
          return;
        }
        const content=main.querySelector('.workspace-board > .groups') ||
          main.querySelector('.workspace-board') || main;
        const available=layout.clientWidth;
        const rem=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;
        const hosts=deck.querySelectorAll('.device-card:not(.cluster-card)').length;
        const clusters=deck.querySelectorAll('.cluster-card').length;
        const wide=innerWidth<1100 || !!main.querySelector('.nl-review');
        const mode=fleetPlacement({width:available,height:content.offsetHeight,rem,hosts,clusters,
          rail:document.documentElement.dataset.rail,wide});
        const changed=layout.dataset.fleetLayout!==mode;
        if(changed)layout.dataset.fleetLayout=mode;
        // The deck uses its natural height, even when it does not fit on
        // screen. In that case page scrolling must reach the last card.
        if(changed){layout.removeAttribute('data-fleet-sticky');schedule();return;}
        const header=document.querySelector('.site-header')?.offsetHeight||54;
        layout.toggleAttribute('data-fleet-sticky',mode==='side'&&deck.offsetHeight+header+55<innerHeight);
        layout.toggleAttribute('data-fleet-fit',mode==='side'&&content.offsetHeight+header+36<innerHeight);
      });
    };
    const size=new ResizeObserver(schedule);
    // Rebind only when a route changes its task or the host inventory changes.
    const watch=()=>{
      const content=main.querySelector('.workspace-board > .groups')||main.querySelector('.workspace-board');
      const deck=fleet.querySelector('.fleet-deck');
      if(state.content!==content||state.deck!==deck){
        size.disconnect();
        size.observe(layout);
        if(content)size.observe(content);
        if(deck)size.observe(deck);
        state.content=content;state.deck=deck;
      }
      schedule();
    };
    state={watch};
    fleetObservers.set(main,state);
    const tree=new MutationObserver(watch);
    for(const root of [main,fleet])tree.observe(root,{childList:true});
    new MutationObserver(schedule).observe(document.documentElement,{attributes:true,attributeFilter:['data-rail','data-text-scale','data-density']});
    addEventListener('resize',schedule,{passive:true});
    addEventListener('ww-layout',schedule);
  }
  state.watch();
}

// The popover lives outside replaceable task content. A refresh can update
// progress without resetting a partially typed filter or keyboard focus.
export function installTaskMenu(main) {
  const menu=document.createElement('nav');
  menu.id='ww-task-menu';
  menu.className='ww-task-menu';
  menu.setAttribute('aria-label','选择任务');
  menu.setAttribute('popover','auto');
  document.body.append(menu);
  const trigger=()=>main.querySelector('[data-task-picker]');
  const opened=()=>menu.matches(':popover-open');
  let frame=0;
  function position(){
    const item=trigger();
    if(!item||!opened())return;
    const box=item.getBoundingClientRect();
    const left=Math.min(Math.max(12,box.left),innerWidth-menu.offsetWidth-12);
    menu.style.left=Math.max(8,left)+'px';
    const below=innerHeight-box.bottom-18,above=box.top-18;
    if(box.bottom<0||box.top>innerHeight){menu.hidePopover();return;}
    const up=below<210&&above>below;
    menu.style.maxHeight=Math.max(92,up?above:below)+'px';
    menu.style.top=up?'auto':Math.max(8,box.bottom+6)+'px';
    menu.style.bottom=up?Math.max(8,innerHeight-box.top+6)+'px':'auto';
  }
  function resized(){
    if(!frame) frame=requestAnimationFrame(()=>{frame=0;position();});
  }
  function filter(){
    const find=menu.querySelector('input');
    const term=(find?.value||'').trim().toLocaleLowerCase();
    let n=0;
    for(const group of menu.querySelectorAll('section')){
      const groupMatches=group.querySelector('h3').textContent.toLocaleLowerCase().includes(term);
      let visible=0;
      for(const a of group.querySelectorAll('a')){
        a.hidden=!groupMatches && !a.textContent.toLocaleLowerCase().includes(term) && !a.hash.toLocaleLowerCase().includes(term);
        if(!a.hidden)visible++;
      }
      group.hidden=visible===0;
      n+=visible;
    }
    menu.querySelector('[role=status]').hidden=!!n;
  }
  function close(restore){
    if(opened())menu.hidePopover();
    if(restore)trigger()?.focus({preventScroll:true});
  }
  function open(btn){
    if(opened()){close(true);return;}
    const options=btn.closest('.task-strip').querySelector('template').content;
    const search=options.querySelectorAll('a').length>7;
    menu.innerHTML=(search?'<label><input type="search" placeholder="查找项目或任务" aria-label="查找项目或任务"></label>':'')
      +'<p hidden role="status">没有匹配的任务</p>';
    menu.append(options.cloneNode(true));
    menu.showPopover({source:btn});
    btn.setAttribute('aria-expanded','true');
    menu.scrollTop=0;
    position();
    const chosen=menu.querySelector('input')||menu.querySelector('[aria-current]')||menu.querySelector('a');
    chosen?.focus({preventScroll:true});
    if(chosen && !search && chosen.offsetTop+chosen.offsetHeight>menu.clientHeight)
      menu.scrollTop=chosen.offsetTop-menu.clientHeight/2;
  }
  menu.addEventListener('input',filter);
  menu.addEventListener('focusout',()=>queueMicrotask(()=>{
    if(opened()&&!menu.contains(document.activeElement)&&document.activeElement!==trigger()&&document.activeElement!==document.body)
      close(false);
  }));
  menu.addEventListener('click',e=>{if(e.target.closest('a'))close(true);});
  menu.addEventListener('keydown',event=>{
    if(event.isComposing || event.metaKey || event.altKey || event.ctrlKey)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return;}
    const links=[...menu.querySelectorAll('a:not([hidden])')];
    if(!links.length)return;
    if(event.target.matches('input')){
      if(event.key==='Enter'){event.preventDefault();links[0].click();return;}
      if(!['ArrowUp','ArrowDown'].includes(event.key))return;
    }
    const pos=links.indexOf(document.activeElement);
    const choices={ArrowDown:(pos+1)%links.length,ArrowUp:pos<=0?links.length-1:pos-1,Home:0,End:links.length-1};
    if(!Object.hasOwn(choices,event.key))return;
    event.preventDefault();links[choices[event.key]].focus({preventScroll:true});
    links[choices[event.key]].scrollIntoView({block:'nearest'});
  });
  const updateTrigger=()=>trigger()?.setAttribute('aria-expanded',String(opened()));
  const observer=new MutationObserver(()=>{if(!trigger())close(false);else{updateTrigger();resized();}});
  menu.addEventListener('toggle',()=>{
    updateTrigger();
    if(opened()){
      observer.observe(main,{childList:true});
      addEventListener('resize',resized);
      addEventListener('scroll',resized,{passive:true});
    }else{
      observer.disconnect();
      removeEventListener('resize',resized);
      removeEventListener('scroll',resized);
      menu.replaceChildren();
    }
  });
  main.addEventListener('click',e=>{
    const button=e.target.closest('[data-task-picker]');
    if(button)open(button);
  });
  main.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'&&e.target.matches('[data-task-picker]')){
      e.preventDefault();open(e.target);
    }
  });
  addEventListener('hashchange',()=>close(false));
}
