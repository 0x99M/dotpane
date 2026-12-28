// A table workbench: edit cells in a grid or import CSV, TSV or Markdown; align, sort, move,
// transpose and undo; export Markdown (padded or compact), HTML or CSV. Kept in dash.storage.

const MAX_ROWS = 200;
const MAX_COLS = 20;
const ALIGN_NEXT = { none: 'left', left: 'center', center: 'right', right: 'none' };
const ALIGN_LABEL = { none: '–', left: 'L', center: 'C', right: 'R' };
const ALIGN_NAME = { none: 'no alignment', left: 'left', center: 'centre', right: 'right' };
const SAMPLE = {
  cells: [
    ['Region', 'Requests', 'p95 (ms)', 'Status'],
    ['Frankfurt', '18240', '212', 'OK'],
    ['Virginia', '9611', '187', 'OK'],
    ['Singapore', '4507', '431', 'Slow'],
    ['São Paulo', '1220', '298', 'OK'],
  ],
  align: ['left', 'right', 'right', 'center'],
};

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const grid = $('grid');
/** @type {string[][]} */
let cells = SAMPLE.cells.map((r) => [...r]);
/** @type {string[]} */
let align = [...SAMPLE.align];
/** @type {{ col: number, dir: number } | null} */
let sorted = null;
/** @type {string[]} */
const undo = [];
let typing = false;
let saveTimer;

// Text out

const width = (s) => [...s].length;

function mdCell(text) {
  return String(text)
    .trim()
    .replace(/\\\|/gu, '|')
    .replaceAll('|', '\\|')
    .replace(/\r?\n/gu, '<br>');
}

function divider(a, w) {
  const n = Math.max(3, w);
  if (a === 'left') return `:${'-'.repeat(n - 1)}`;
  if (a === 'right') return `${'-'.repeat(n - 1)}:`;
  if (a === 'center') return `:${'-'.repeat(Math.max(1, n - 2))}:`;
  return '-'.repeat(n);
}

function pad(s, w, a) {
  const gap = w - width(s);
  if (gap <= 0) return s;
  if (a === 'right') return ' '.repeat(gap) + s;
  if (a === 'center') return ' '.repeat(gap >> 1) + s + ' '.repeat(gap - (gap >> 1));
  return s + ' '.repeat(gap);
}

function toMarkdown(rows, aligns, padded) {
  const esc = rows.map((r) => r.map(mdCell));
  const widths = esc[0].map((_, c) => (padded ? Math.max(3, ...esc.map((r) => width(r[c]))) : 3));
  const line = (r) =>
    `| ${r.map((s, c) => (padded ? pad(s, widths[c], aligns[c]) : s)).join(' | ')} |`;
  return [
    line(esc[0]),
    `| ${widths.map((w, c) => divider(aligns[c], w)).join(' | ')} |`,
    ...esc.slice(1).map(line),
  ].join('\n');
}

function html(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replace(/\r?\n/gu, '<br>');
}

function toHtml(rows, aligns) {
  const attr = (c) => (aligns[c] === 'none' ? '' : ` style="text-align: ${aligns[c]}"`);
  const row = (r, tag) =>
    `    <tr>\n${r.map((s, c) => `      <${tag}${attr(c)}>${html(s)}</${tag}>`).join('\n')}\n    </tr>`;
  return [
    '<table>',
    '  <thead>',
    row(rows[0], 'th'),
    '  </thead>',
    '  <tbody>',
    ...rows.slice(1).map((r) => row(r, 'td')),
    '  </tbody>',
    '</table>',
  ].join('\n');
}

function toCsv(rows) {
  const field = (s) =>
    /[",\r\n]/u.test(s) || /^\s|\s$/u.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  return rows.map((r) => r.map(field).join(',')).join('\n');
}

function exportText(format) {
  if (format === 'HTML') return toHtml(cells, align);
  if (format === 'CSV') return toCsv(cells);
  return toMarkdown(cells, align, format !== 'Markdown (compact)');
}

// Text in

// RFC 4180: quoted fields may hold the delimiter, line breaks and "" for a quote.
function parseDelimited(text, delim) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows: rows.filter((r) => r.some((s) => s.trim() !== '')), aligns: null };
}

const SEP = /^:?-+:?$/u;

function parseMarkdown(text) {
  const rows = [];
  /** @type {string[] | null} */
  let aligns = null;
  for (const raw of text.split(/\r?\n/u)) {
    let line = raw.trim();
    if (!line.includes('|')) continue;
    if (line.startsWith('|')) line = line.slice(1);
    if (line.endsWith('|') && !line.endsWith('\\|')) line = line.slice(0, -1);
    const parts = line.split(/(?<!\\)\|/u).map((s) =>
      s
        .trim()
        .replaceAll('\\|', '|')
        .replace(/<br\s*\/?>/giu, '\n'),
    );
    if (
      aligns === null &&
      rows.length === 1 &&
      parts.every((s) => SEP.test(s.replace(/\s/gu, '')))
    ) {
      aligns = parts.map((s) => {
        const l = s.startsWith(':');
        const r = s.endsWith(':');
        return l && r ? 'center' : r ? 'right' : l ? 'left' : 'none';
      });
      continue;
    }
    rows.push(parts);
  }
  return { rows, aligns };
}

function detect(text) {
  const lines = text.split(/\r?\n/u).filter((l) => l.trim() !== '');
  if (lines.length === 0) return 'csv';
  if (lines[0].trim().startsWith('|') || (lines[1] && /^\s*\|?\s*:?-{3,}/u.test(lines[1])))
    return 'md';
  if (lines[0].includes('\t')) return 'tsv';
  return 'csv';
}

function parse(text, kind) {
  const k = kind === 'auto' ? detect(text) : kind;
  let result;
  let label;
  if (k === 'md') {
    result = parseMarkdown(text);
    label = 'Markdown';
  } else if (k === 'tsv') {
    result = parseDelimited(text, '\t');
    label = 'TSV';
  } else {
    const first = text.split(/\r?\n/u, 1)[0];
    const semi = (first.match(/;/gu) ?? []).length > (first.match(/,/gu) ?? []).length;
    result = parseDelimited(text, semi ? ';' : ',');
    label = semi ? 'CSV with semicolons' : 'CSV';
  }
  const cols = Math.min(MAX_COLS, Math.max(0, ...result.rows.map((r) => r.length)));
  const rows = result.rows
    .slice(0, MAX_ROWS)
    .map((r) => Array.from({ length: cols }, (_, c) => r[c] ?? ''));
  const aligns = Array.from({ length: cols }, (_, c) => result.aligns?.[c] ?? 'none');
  return { rows, aligns, label, cut: result.rows.length > MAX_ROWS };
}

// State

function snapshot() {
  undo.push(JSON.stringify({ cells, align }));
  if (undo.length > 40) undo.shift();
  $('undo').disabled = false;
}

function change(fn) {
  snapshot();
  fn();
  sorted = null;
  drawGrid();
  save();
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('table', { cells, align })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function showText() {
  const body = cells.length - 1;
  const cols = cells[0].length;
  $('status').textContent =
    `${cols} column${cols === 1 ? '' : 's'} · ${body} row${body === 1 ? '' : 's'} + header`;
  $('preview').textContent = toMarkdown(cells, align, true);
  $('out').textContent = exportText($('format').value);
  $('copy').textContent = 'Copy';
}

// Grid

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function tool(label, title, act, data) {
  const b = el('button', 'tool', label);
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.dataset.act = act;
  b.dataset.i = String(data);
  return b;
}

function drawGrid() {
  const cols = cells[0].length;
  const head = el('tr', 'controls');
  for (let c = 0; c < cols; c++) {
    const th = el('th');
    const name = cells[0][c] || `column ${c + 1}`;
    const arrow = sorted?.col === c ? (sorted.dir > 0 ? '↑' : '↓') : '⇅';
    th.append(
      tool(ALIGN_LABEL[align[c]], `Align ${name}: ${ALIGN_NAME[align[c]]}`, 'align', c),
      tool(arrow, `Sort by ${name}`, 'sort', c),
      tool('←', `Move ${name} left`, 'left', c),
      tool('×', `Delete ${name}`, 'del-col', c),
    );
    head.append(th);
  }
  head.append(el('th'));
  const rows = cells.map((row, r) => {
    const tr = el('tr');
    row.forEach((value, c) => {
      const td = el(r === 0 ? 'th' : 'td');
      const input = el('input');
      input.value = value;
      input.dataset.r = String(r);
      input.dataset.c = String(c);
      input.spellcheck = false;
      input.style.textAlign = align[c] === 'none' ? '' : align[c];
      input.setAttribute(
        'aria-label',
        r === 0 ? `Header ${c + 1}` : `Row ${r}, ${cells[0][c] || `column ${c + 1}`}`,
      );
      td.append(input);
      tr.append(td);
    });
    const end = el('td', 'row-tools');
    if (r > 0)
      end.append(
        tool('↑', `Move row ${r} up`, 'up', r),
        tool('↓', `Move row ${r} down`, 'down', r),
        tool('×', `Delete row ${r}`, 'del-row', r),
      );
    tr.append(end);
    return tr;
  });
  grid.replaceChildren(head, ...rows);
  showText();
}

function sortKey(s) {
  const n = Number(s.replace(/[,\s%$€£]/gu, ''));
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
}

function sortBy(col) {
  const dir = sorted?.col === col && sorted.dir > 0 ? -1 : 1;
  snapshot();
  const body = cells.slice(1);
  body.sort((a, b) => {
    const x = sortKey(a[col]);
    const y = sortKey(b[col]);
    if (x !== null && y !== null) return (x - y) * dir;
    if (a[col].trim() === '') return 1;
    if (b[col].trim() === '') return -1;
    return a[col].localeCompare(b[col], undefined, { numeric: true, sensitivity: 'base' }) * dir;
  });
  cells = [cells[0], ...body];
  sorted = { col, dir };
  drawGrid();
  save();
}

grid.addEventListener('click', (e) => {
  const b = /** @type {HTMLElement} */ (e.target).closest('button');
  if (!b) return;
  const i = Number(b.dataset.i);
  const act = b.dataset.act;
  if (act === 'sort') return sortBy(i);
  if (act === 'align') return change(() => (align[i] = ALIGN_NEXT[align[i]]));
  if (act === 'left' && i > 0)
    return change(() => {
      for (const r of cells) [r[i - 1], r[i]] = [r[i], r[i - 1]];
      [align[i - 1], align[i]] = [align[i], align[i - 1]];
    });
  if (act === 'del-col' && cells[0].length > 1)
    return change(() => {
      for (const r of cells) r.splice(i, 1);
      align.splice(i, 1);
    });
  if (act === 'up' && i > 1)
    return change(() => ([cells[i - 1], cells[i]] = [cells[i], cells[i - 1]]));
  if (act === 'down' && i < cells.length - 1)
    return change(() => ([cells[i + 1], cells[i]] = [cells[i], cells[i + 1]]));
  if (act === 'del-row' && cells.length > 2) change(() => cells.splice(i, 1));
});

grid.addEventListener('focusin', () => (typing = false));
grid.addEventListener('input', (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (!typing) snapshot();
  typing = true;
  cells[Number(input.dataset.r)][Number(input.dataset.c)] = input.value;
  sorted = null;
  showText();
  save();
});

function focusCell(r, c) {
  const input = grid.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
  if (input instanceof HTMLInputElement) {
    input.focus();
    input.select();
  }
}

grid.addEventListener('keydown', (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement) || e.key !== 'Enter') return;
  e.preventDefault();
  const r = Number(input.dataset.r) + (e.shiftKey ? -1 : 1);
  if (r < 0) return;
  if (r >= cells.length) {
    if (cells.length >= MAX_ROWS) return;
    change(() => cells.push(cells[0].map(() => '')));
  }
  focusCell(r, Number(input.dataset.c));
});

$('add-row').addEventListener('click', () => {
  if (cells.length < MAX_ROWS) change(() => cells.push(cells[0].map(() => '')));
});
$('add-col').addEventListener('click', () => {
  if (cells[0].length >= MAX_COLS) return;
  change(() => {
    cells.forEach((r, i) => r.push(i === 0 ? `Column ${r.length + 1}` : ''));
    align.push('none');
  });
});
$('transpose').addEventListener('click', () => {
  if (cells.length > MAX_COLS) {
    $('status').textContent = `Transpose needs ${MAX_COLS} rows or fewer`;
    return;
  }
  change(() => {
    cells = cells[0].map((_, c) => cells.map((r) => r[c]));
    align = cells[0].map(() => 'none');
  });
});
$('clear').addEventListener('click', () =>
  change(() => {
    cells = [cells[0].map((_, c) => `Column ${c + 1}`), cells[0].map(() => '')];
    align = cells[0].map(() => 'none');
  }),
);
$('undo').addEventListener('click', () => {
  const last = undo.pop();
  if (last === undefined) return;
  ({ cells, align } = JSON.parse(last));
  sorted = null;
  $('undo').disabled = undo.length === 0;
  drawGrid();
  save();
});

// Paste and export

function previewPaste() {
  const text = $('paste').value;
  $('import').disabled = text.trim() === '';
  if (text.trim() === '') {
    $('found').textContent = 'Paste a table above. Spreadsheet cells paste as TSV.';
    return null;
  }
  const p = parse(text, $('kind').value);
  if (p.rows.length === 0) {
    $('found').textContent = 'No rows found in that text.';
    $('import').disabled = true;
    return null;
  }
  const cols = p.rows[0].length;
  $('found').textContent =
    `${p.label}: ${p.rows.length} row${p.rows.length === 1 ? '' : 's'} × ${cols} column${cols === 1 ? '' : 's'}${p.cut ? ` (first ${MAX_ROWS} rows kept)` : ''}`;
  return p;
}

$('paste').addEventListener('input', previewPaste);
$('kind').addEventListener('change', previewPaste);
$('import').addEventListener('click', () => {
  const p = previewPaste();
  if (p === null) return;
  change(() => {
    const header = $('has-header').checked ? [] : [p.rows[0].map((_, c) => `Column ${c + 1}`)];
    cells = [...header, ...p.rows];
    if (cells.length < 2) cells.push(cells[0].map(() => ''));
    align = p.aligns;
  });
  setTab('table');
});

$('format').addEventListener('change', showText);

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

$('copy').addEventListener('click', async () => {
  const ok = await copyText($('out').textContent);
  $('copy').textContent = ok ? 'Copied' : 'Select and copy';
  if (!ok) getSelection()?.selectAllChildren($('out'));
});

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
}
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));

// Start

function valid(v) {
  if (v === null || typeof v !== 'object' || !Array.isArray(v.cells) || !Array.isArray(v.align))
    return false;
  const cols = Array.isArray(v.cells[0]) ? v.cells[0].length : 0;
  return (
    cols >= 1 &&
    cols <= MAX_COLS &&
    v.cells.length >= 2 &&
    v.cells.length <= MAX_ROWS &&
    v.align.length === cols &&
    v.align.every((a) => a in ALIGN_NEXT) &&
    v.cells.every(
      (r) => Array.isArray(r) && r.length === cols && r.every((s) => typeof s === 'string'),
    )
  );
}

function applyProps(props) {
  const formats = ['Markdown', 'Markdown (compact)', 'HTML', 'CSV'];
  $('format').value = formats.includes(String(props.format)) ? String(props.format) : 'Markdown';
  showText();
}

try {
  const stored = await dash.storage.get('table');
  if (valid(stored)) ({ cells, align } = /** @type {any} */ (stored));
} catch (err) {
  dash.log('could not read the table:', err.code ?? err);
}
$('undo').disabled = true;
drawGrid();
previewPaste();
applyProps(dash.props);
dash.onProps(applyProps);
setTab(dash.props.tab === 'Paste' ? 'paste' : dash.props.tab === 'Export' ? 'export' : 'table');
