// A Smartsheet sheet every 10 minutes with a summary (row counts, checked share, overdue dates and a
// bar chart per dropdown column) and in-place editing of text, date, dropdown and checkbox cells.
const HOSTS = ['api.smartsheet.com', 'api.smartsheet.eu', 'api.smartsheet.au'];
const AUTH = { authorization: 'Bearer {{secrets.SMARTSHEET_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const EDITABLE = new Set(['TEXT_NUMBER', 'DATE', 'CHECKBOX', 'PICKLIST']);
const body = document.getElementById('body');
const title = document.getElementById('title');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'summary';
let sheet = null;
let editing = '';

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Smartsheet answered ${err.status}; check the token and region.`;
  if (err?.status === 404) return 'Smartsheet has no sheet with that ID for this token.';
  if (err?.status) return `Smartsheet answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Smartsheet token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Smartsheet did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Smartsheet (${code}).`
    : 'Smartsheet sent an answer the pane could not read.';
}

const host = () => (HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0]);

async function call(path, init = {}) {
  const res = await dash.fetch(`https://${host()}/2.0${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('smartsheet'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function sheetId() {
  const own = String(dash.props.sheetId ?? '').replace(/\D/g, '');
  if (own !== '') return own;
  const { data } = await call('/sheets?pageSize=100', { cache: 600 });
  const sheets = Array.isArray(data) ? data : [];
  sheets.sort((a, b) => String(b.modifiedAt).localeCompare(String(a.modifiedAt)));
  if (sheets.length === 0) throw Object.assign(new Error('none'), { status: 404 });
  return String(sheets[0].id);
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function cellText(cell, column) {
  if (!cell) return '';
  if (column?.type === 'CHECKBOX') return cell.value === true ? '✓' : '';
  if (column?.type === 'DATE' && isDay(cell.value))
    return new Date(`${cell.value}T12:00:00`).toLocaleDateString([], {
      day: 'numeric',
      month: 'short',
    });
  const v = cell.displayValue ?? cell.value;
  return v === null || v === undefined || typeof v === 'object' ? '' : String(v);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

const columns = () => (sheet?.columns ?? []).filter((c) => !c.hidden);
const cellsOf = (row) => new Map((row.cells ?? []).map((c) => [c.columnId, c]));

function stat(value, label) {
  const box = el('div', 'stat');
  box.append(el('strong', '', value), el('span', '', label));
  return box;
}

function bars(column, rows) {
  const counts = new Map((column.options ?? []).map((o) => [String(o), 0]));
  for (const row of rows) {
    const v = cellText(cellsOf(row).get(column.id), column) || 'Empty';
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const entries = [...counts.entries()].filter(([k, n]) => n > 0 || k !== 'Empty');
  const most = Math.max(1, ...entries.map(([, n]) => n));
  const width = 320;
  const rowH = 22;
  const label = 110;
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${entries.length * rowH}`,
    role: 'img',
    'aria-label': `${column.title}: ${entries.map(([k, n]) => `${k} ${n}`).join(', ')}`,
  });
  entries.forEach(([k, n], i) => {
    const y = i * rowH;
    chart.append(svg('text', { x: 0, y: y + 14, class: 'note' }, k.slice(0, 18)));
    chart.append(
      svg('rect', { x: label, y: y + 4, width: width - label - 30, height: 12, class: 'track' }),
    );
    chart.append(
      svg('rect', {
        x: label,
        y: y + 4,
        width: ((width - label - 30) * n) / most,
        height: 12,
        rx: 2,
        class: 'lime',
      }),
    );
    chart.append(
      svg('text', { x: width, y: y + 14, class: 'label', 'text-anchor': 'end' }, String(n)),
    );
  });
  return chart;
}

function summaryView() {
  const rows = sheet?.rows ?? [];
  const cols = columns();
  const stats = el('div', 'stats');
  const total = Number(sheet?.totalRowCount);
  stats.append(stat(String(Number.isFinite(total) ? total : rows.length), 'rows'));
  const box = cols.find((c) => c.type === 'CHECKBOX');
  if (box && rows.length > 0) {
    const ticked = rows.filter((r) => cellsOf(r).get(box.id)?.value === true).length;
    stats.append(stat(`${Math.round((ticked / rows.length) * 100)}%`, `${box.title} ticked`));
  }
  const date = cols.find((c) => c.type === 'DATE');
  if (date) {
    const now = today();
    const late = rows.filter((r) => {
      const cells = cellsOf(r);
      const v = cells.get(date.id)?.value;
      return isDay(v) && v < now && !(box && cells.get(box.id)?.value === true);
    }).length;
    stats.append(stat(String(late), `past ${date.title}`));
  }
  const parts = [stats];
  for (const c of cols.filter((col) => col.type === 'PICKLIST').slice(0, 3))
    parts.push(el('h3', '', c.title), bars(c, rows));
  if (parts.length === 1) parts.push(el('p', 'empty', 'Add a dropdown column to see a chart.'));
  return parts;
}

function editor(row) {
  const cells = cellsOf(row);
  const form = el('form');
  form.style.gridColumn = '1 / 3';
  const inputs = [];
  for (const c of columns()
    .filter((col) => EDITABLE.has(col.type))
    .slice(0, 6)) {
    const cell = cells.get(c.id);
    if (cell?.formula || c.formula || c.systemColumnType || c.locked) continue;
    const label = el('label', '', c.title);
    let input;
    if (c.type === 'PICKLIST') {
      input = el('select');
      for (const o of ['', ...(c.options ?? [])]) {
        const opt = el('option', '', String(o) || '—');
        opt.value = String(o);
        opt.selected = String(cell?.value ?? '') === String(o);
        input.append(opt);
      }
    } else {
      input = el('input');
      if (c.type === 'CHECKBOX') {
        input.type = 'checkbox';
        input.checked = cell?.value === true;
      } else {
        input.type = c.type === 'DATE' ? 'date' : 'text';
        input.value = cell?.value === undefined || cell?.value === null ? '' : String(cell.value);
      }
    }
    label.append(input);
    form.append(label);
    inputs.push({ column: c, input, before: cell?.value });
  }
  const save = el('button', 'primary', 'Save');
  save.type = 'submit';
  const cancel = el('button', '', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => {
    editing = '';
    render();
  });
  form.append(save, cancel);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const changed = [];
    for (const { column, input, before } of inputs) {
      let value = column.type === 'CHECKBOX' ? input.checked : input.value;
      if (column.type === 'TEXT_NUMBER' && typeof before === 'number' && value !== '')
        value = Number.isFinite(Number(value)) ? Number(value) : value;
      if (value !== (before ?? (column.type === 'CHECKBOX' ? false : '')))
        changed.push({ columnId: column.id, value });
    }
    if (changed.length === 0) {
      editing = '';
      return render();
    }
    save.disabled = true;
    void saveRow(row, changed);
  });
  return form;
}

async function saveRow(row, cells) {
  try {
    const res = await call(`/sheets/${sheet.id}/rows`, {
      method: 'PUT',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify([{ id: row.id, cells }]),
    });
    const updated = res.result?.[0];
    if (updated) sheet.rows = sheet.rows.map((r) => (r.id === row.id ? { ...r, ...updated } : r));
    say(`Saved row ${row.rowNumber ?? ''}.`.replace(' .', '.'));
  } catch (err) {
    say(problem(err));
  }
  editing = '';
  render();
}

function rowsView() {
  const cols = columns();
  const primary = cols.find((c) => c.primary) ?? cols[0];
  const others = cols.filter((c) => c !== primary).slice(0, 6);
  const rows = sheet?.rows ?? [];
  if (rows.length === 0) return [el('p', 'empty', 'This sheet has no rows yet.')];
  const ol = el('ol');
  for (const row of rows) {
    const cells = cellsOf(row);
    const li = el('li');
    const side = el('span', 'side', row.rowNumber ? `#${row.rowNumber}` : '');
    const edit = el('button', '', 'Edit');
    edit.type = 'button';
    edit.setAttribute('aria-label', `Edit row ${row.rowNumber ?? ''}`.trim());
    edit.addEventListener('click', () => {
      editing = String(row.id);
      render();
    });
    side.append(edit);
    const meta = el('span', 'meta');
    for (const c of others) {
      const text = cellText(cells.get(c.id), c);
      if (text === '') continue;
      const tag = el('span', 'chip');
      tag.append(el('b', '', `${c.title}: `), text);
      meta.append(tag);
    }
    li.append(el('span', 'name', cellText(cells.get(primary?.id), primary) || 'Empty row'), side);
    li.append(editing === String(row.id) ? editor(row) : meta);
    ol.append(li);
  }
  return [ol];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  title.textContent = sheet?.name || 'Smartsheet';
  body.replaceChildren(...(view === 'rows' ? rowsView() : summaryView()));
}

async function load() {
  if (editing !== '') return;
  try {
    const id = await sheetId();
    const rows = Math.min(500, Math.max(10, Number(dash.props.rows) || 200));
    sheet = await call(`/sheets/${id}?pageSize=${rows}&page=1`);
    say('');
    render();
  } catch (err) {
    dash.log('Smartsheet call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'summary';
    editing = '';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
