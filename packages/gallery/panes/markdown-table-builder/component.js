// Builds a Markdown table from a grid of cells: the first row is the header, the output is
// padded so the columns line up, and pipes are escaped. The table is kept in dash.storage.

const MAX_ROWS = 100;
const MAX_COLS = 12;
const SAMPLE = [
  ['Pane', 'Plan', 'Refresh'],
  ['Clock', 'Pro', 'None'],
  ['Weather', 'Pro', 'Every 30 minutes'],
  ['Kanban board', 'Max', 'None'],
];
const ALIGNS = { None: 'none', Left: 'left', Center: 'center', Right: 'right' };

const grid = /** @type {HTMLTableElement} */ (document.getElementById('grid'));
const out = document.getElementById('out');
const status = document.getElementById('status');
const copyBtn = /** @type {HTMLButtonElement} */ (document.getElementById('copy'));
/** @type {string[][]} */
let cells = SAMPLE.map((r) => [...r]);
let align = ALIGNS[String(dash.props.align)] ?? 'none';
let saveTimer;

// One cell as Markdown: pipes escaped, line breaks as <br>, outer spaces trimmed.
function escapeCell(text) {
  return String(text)
    .trim()
    .replace(/\\\|/gu, '|')
    .replaceAll('|', '\\|')
    .replace(/\r?\n/gu, '<br>');
}

const width = (s) => [...s].length;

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
  if (a === 'center') {
    const left = Math.floor(gap / 2);
    return ' '.repeat(left) + s + ' '.repeat(gap - left);
  }
  return s + ' '.repeat(gap);
}

function toMarkdown(rows, a) {
  const esc = rows.map((r) => r.map(escapeCell));
  const cols = esc[0].length;
  const widths = Array.from({ length: cols }, (_, c) =>
    Math.max(3, ...esc.map((r) => width(r[c] ?? ''))),
  );
  const line = (r) => `| ${r.map((s, c) => pad(s, widths[c], a)).join(' | ')} |`;
  return [
    line(esc[0]),
    `| ${widths.map((w) => divider(a, w)).join(' | ')} |`,
    ...esc.slice(1).map(line),
  ].join('\n');
}

function render() {
  out.textContent = toMarkdown(cells, align);
  const body = cells.length - 1;
  status.textContent = `${cells[0].length} column${cells[0].length === 1 ? '' : 's'} · ${body} row${body === 1 ? '' : 's'} plus the header`;
  copyBtn.textContent = 'Copy';
}

function drawGrid() {
  grid.replaceChildren();
  cells.forEach((row, r) => {
    const tr = document.createElement('tr');
    row.forEach((value, c) => {
      const td = document.createElement(r === 0 ? 'th' : 'td');
      const input = document.createElement('input');
      input.value = value;
      input.dataset.r = String(r);
      input.dataset.c = String(c);
      input.spellcheck = false;
      input.setAttribute(
        'aria-label',
        r === 0 ? `Header ${c + 1}` : `Row ${r}, ${cells[0][c] || `column ${c + 1}`}`,
      );
      td.append(input);
      tr.append(td);
    });
    grid.append(tr);
  });
  render();
}

function focusCell(r, c) {
  const input = grid.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
  if (input instanceof HTMLInputElement) {
    input.focus();
    input.select();
  }
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('table', { cells }).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function change(fn) {
  fn();
  drawGrid();
  save();
}

grid.addEventListener('input', (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement)) return;
  cells[Number(input.dataset.r)][Number(input.dataset.c)] = input.value;
  render();
  save();
});

// Enter goes down a row, and past the last row adds one.
grid.addEventListener('keydown', (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement) || e.key !== 'Enter') return;
  e.preventDefault();
  const r = Number(input.dataset.r) + (e.shiftKey ? -1 : 1);
  const c = Number(input.dataset.c);
  if (r < 0) return;
  if (r >= cells.length) {
    if (cells.length >= MAX_ROWS) return;
    change(() => cells.push(cells[0].map(() => '')));
  }
  focusCell(r, c);
});

document.getElementById('add-row').addEventListener('click', () => {
  if (cells.length >= MAX_ROWS) return;
  change(() => cells.push(cells[0].map(() => '')));
  focusCell(cells.length - 1, 0);
});
document.getElementById('del-row').addEventListener('click', () => {
  if (cells.length > 2) change(() => cells.pop());
});
document.getElementById('add-col').addEventListener('click', () => {
  if (cells[0].length >= MAX_COLS) return;
  change(() => cells.forEach((r, i) => r.push(i === 0 ? `Column ${r.length + 1}` : '')));
});
document.getElementById('del-col').addEventListener('click', () => {
  if (cells[0].length > 1) change(() => cells.forEach((r) => r.pop()));
});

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

copyBtn.addEventListener('click', async () => {
  const ok = await copyText(out.textContent);
  copyBtn.textContent = ok ? 'Copied' : 'Select and copy';
  if (!ok) getSelection()?.selectAllChildren(out);
});

// A stored table is used only if it is a rectangle of strings.
function valid(v) {
  return (
    v !== null &&
    typeof v === 'object' &&
    Array.isArray(v.cells) &&
    v.cells.length >= 2 &&
    v.cells.length <= MAX_ROWS &&
    v.cells.every(
      (r) =>
        Array.isArray(r) &&
        r.length === v.cells[0].length &&
        r.length >= 1 &&
        r.length <= MAX_COLS &&
        r.every((s) => typeof s === 'string'),
    )
  );
}

try {
  const stored = await dash.storage.get('table');
  if (valid(stored)) cells = /** @type {any} */ (stored).cells;
} catch (err) {
  dash.log('could not read the table:', err.code ?? err);
}
dash.onProps((props) => {
  align = ALIGNS[String(props.align)] ?? 'none';
  render();
});
drawGrid();
