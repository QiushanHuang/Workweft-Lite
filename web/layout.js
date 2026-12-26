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
}
