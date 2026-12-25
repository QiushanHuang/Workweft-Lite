// A display-only Markdown subset. No HTML input, link resolution or embed handlers.
import {safe} from './format.js';

const fence = /^\s*(`{3,}|~{3,})(.*)$/;
const listItem = /^(\s*)(?:[-+*]|(\d{1,9})[.)])\s+(.+)$/;
const quote = /^\s*>(?:[ \t]|$)/;
const heading = /^\s*(#{1,6})[ \t]+(.+)$/;
const tokens = /\\([\\`*_|~])|`([^`\n]+)`|\*\*([^*\n]+)\*\*|(?<!\w)__([^_\n]+)__(?!\w)|~~([^~\n]+)~~|(?<![\w*])\*(?!\s)([^*\n]+)(?<!\s)\*(?![\w*])|(?<!\w)_(?!\s)([^_\n]+)(?<!\s)_(?!\w)/g;

function inline(text) {
  // Escape once before emitting fixed tags. Never reparse code as markup.
  return safe(text).replace(tokens, (raw, literal, code, bold, strong, strike, italic, emphasis) => {
    if (literal) return literal;
    if (code) return '<code>' + code + '</code>';
    const tag = strike ? 's' : bold || strong ? 'strong' : 'em';
    const body = bold || strong || strike || italic || emphasis;
    return '<' + tag + '>' + body.replace(/`([^`\n]+)`/g, '<code>$1</code>') + '</' + tag + '>';
  });
}

function codeBlock(lines, info) {
  // The clipboard target is the single pre > code text node, never its toolbar.
  const source = lines.join('\n');
  const language = info.trim().split(/\s+/, 1)[0];
  const label = (/^[a-z0-9_+#.-]{1,24}$/i.test(language) ? language : '代码') + ' · ' + lines.length + ' 行';
  const button = '<button type="button" data-cx-ui data-cx-copy-code>复制所示代码</button>';
  const pre = '<pre tabindex="0" aria-label="代码正文"><code>' + safe(source) + '</code></pre>';
  if (lines.length > 14 || source.length > 1000) {
    return '<details class="cx-code"><summary data-cx-ui>' + label + '</summary>' + button + pre + '</details>';
  }
  return '<div class="cx-code"><div class="cx-code-head" data-cx-ui><span>' + label + '</span>'
    + button + '</div>' + pre + '</div>';
}

// Preserve escaped pipes and pipes in inline code. Outer pipes are optional.
function cells(line) {
  if (!line?.includes('|')) return [];
  const fields = line.trim().split(/(\\.|`[^`\n]+`|\|)/);
  const row = [''];
  for (const field of fields) {
    if (field === '|') row.push('');
    else row[row.length - 1] += field;
  }
  if (row.length === 1) return [];
  if (!row[0]) row.shift();
  if (!row.at(-1)) row.pop();
  return row.map(cell => cell.trim());
}

function table(lines, start) {
  const format = cells(lines[start + 1]);
  if (!format.length || !format.every(cell => /^:?-+:?$/.test(cell))) return null;
  const titles = cells(lines[start]);
  if (titles.length !== format.length) return null;
  const align = format.map(spec => !spec.endsWith(':') ? '' :
    spec.startsWith(':') ? ' class="cx-center"' : ' class="cx-end"');
  function row(values, tag) {
    return '<tr>' + values.map((value, i) => '<' + tag + (tag === 'th' ? ' scope="col"' : '')
      + align[i] + '>' + inline(value) + '</' + tag + '>').join('') + '</tr>';
  }
  let next = start + 2;
  const body = [];
  while (next < lines.length) {
    const values = cells(lines[next]);
    if (values.length !== titles.length || fence.test(lines[next])) break;
    body.push(row(values, 'td'));
    next++;
  }
  return {next, html: '<div class="cx-table" role="region" aria-label="对话表格" tabindex="0">'
    + '<table><thead>' + row(titles, 'th') + '</thead><tbody>' + body.join('') + '</tbody></table></div>'};
}

function list(lines, start, first, depth) {
  const ordered = Boolean(first[2]);
  const tag = ordered ? 'ol' : 'ul';
  const attr = ordered && Number(first[2]) !== 1 ? ' start="' + Number(first[2]) + '"' : '';
  const indent = first[1].length;
  let next = start, html = '<' + tag + attr + '>';
  while (next < lines.length) {
    const item = listItem.exec(lines[next]);
    if (!item || item[1].length !== indent || Boolean(item[2]) !== ordered) break;
    const content = [item[3]];
    next++;
    while (next < lines.length && /^\s/.test(lines[next]) && lines[next].trim()
        && lines[next].search(/\S/) > indent) {
      content.push(lines[next++].slice(indent + 1));
    }
    html += '<li>' + (content.length > 1 && depth < 4
      ? blocks(content, depth + 1) : inline(content.join('\n'))) + '</li>';
  }
  return {next, html: html + '</' + tag + '>'};
}

function blocks(lines, depth) {
  const output = [], paragraph = [];
  function flush() {
    if (paragraph.length) output.push('<p>' + inline(paragraph.join('\n')) + '</p>');
    paragraph.length = 0;
  }
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { flush(); i++; continue; }
    const open = fence.exec(line);
    if (open) {
      flush();
      const first = ++i;
      while (i < lines.length) {
        const close = lines[i].trim();
        if (close.startsWith(open[1]) && !close.split('').some(c => c !== open[1][0])) break;
        i++;
      }
      output.push(codeBlock(lines.slice(first, i), open[2]));
      i++;
      continue;
    }
    const title = heading.exec(line);
    if (title) {
      flush();
      const tag = 'h' + Math.min(6, Math.max(4, title[1].length + 2));
      output.push('<' + tag + '>' + inline(title[2]) + '</' + tag + '>');
      i++;
      continue;
    }
    if (quote.test(line) && depth < 4) {
      flush();
      const quoted = [];
      while (i < lines.length && quote.test(lines[i])) quoted.push(lines[i++].replace(quote, ''));
      output.push('<blockquote>' + blocks(quoted, depth + 1) + '</blockquote>');
      continue;
    }
    const item = listItem.exec(line);
    const group = item ? list(lines, i, item, depth) : line.includes('|') && table(lines, i);
    if (group) {
      flush();
      output.push(group.html);
      i = group.next;
      continue;
    }
    paragraph.push(line);
    i++;
  }
  flush();
  return output.join('');
}

export function message(text) {
  return blocks(String(text ?? '').replace(/\r\n?/g, '\n').split('\n'), 0);
}
