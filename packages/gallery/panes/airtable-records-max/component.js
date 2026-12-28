// Groups the records of an Airtable table by a field, with the count and the sum of a number field
// per group, and lets you edit one field in place (PATCH with typecast). Refreshes every hour by
// default, because Airtable's Free plan allows 1,000 API calls a month.
const AUTH = { authorization: 'Bearer {{secrets.AIRTABLE_TOKEN}}' };
const EVERY = {
  'Every hour': 3600,
  'Every 15 minutes': 900,
  'Every 5 minutes': 300,
};
const NONE = '(empty)';
const body = document.getElementById('body');
const title = document.getElementById('title');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);

let view = 'summary';
let records = [];
let stop = () => undefined;
let every = 0;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Airtable token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Airtable did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Airtable (${code}).`
    : 'Airtable sent an answer the pane could not read.';
}

function statusText(status) {
  if (status === 401 || status === 403)
    return `Airtable answered ${status}; check the token and its access to this base.`;
  if (status === 404) return 'Airtable answered 404; check the link and the table name.';
  if (status === 422) return 'Airtable answered 422; that value does not fit the field.';
  if (status === 429) return 'Airtable says the API limit is reached; try a slower refresh.';
  return `Airtable answered ${status}.`;
}

function target() {
  const link = String(dash.props.link ?? '');
  const base = link.match(/app[A-Za-z0-9]{14}/)?.[0] ?? '';
  const table = link.match(/tbl[A-Za-z0-9]{14}/)?.[0] ?? String(dash.props.table ?? '').trim();
  const view = link.match(/viw[A-Za-z0-9]{14}/)?.[0] ?? '';
  return { base, table, view };
}

/** Any Airtable cell value (JSON cell format) as short text. */
function text(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number')
    return Number.isFinite(value)
      ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const parts = value.map(text).filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : '';
  }
  if (typeof value === 'object') {
    for (const key of ['name', 'filename', 'label', 'value', 'email'])
      if (typeof value[key] === 'string' || typeof value[key] === 'number')
        return String(value[key]);
    if (typeof value.specialValue === 'string') return value.specialValue;
  }
  return '';
}

const sumText = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function fieldsInUse() {
  const keys = [];
  for (const r of records)
    for (const k of Object.keys(r.fields ?? {})) if (!keys.includes(k)) keys.push(k);
  const wantedTitle = String(dash.props.titleField ?? '').trim();
  const titleKey = keys.includes(wantedTitle)
    ? wantedTitle
    : keys.includes('Name')
      ? 'Name'
      : (keys[0] ?? '');
  const groupKey = String(dash.props.groupBy ?? '').trim();
  const wantedSum = String(dash.props.sumField ?? '').trim();
  const numeric = (k) => records.some((r) => typeof r.fields?.[k] === 'number');
  const sumKey =
    wantedSum !== '' ? wantedSum : (keys.find((k) => k !== groupKey && numeric(k)) ?? '');
  const editKey = String(dash.props.editField ?? '').trim() || groupKey;
  return { titleKey, groupKey, sumKey, editKey };
}

function groups(keys) {
  const map = new Map();
  for (const r of records) {
    const name = text(r.fields?.[keys.groupKey]) || NONE;
    const g = map.get(name) ?? { name, count: 0, sum: 0, records: [] };
    g.count += 1;
    const n = r.fields?.[keys.sumKey];
    if (typeof n === 'number' && Number.isFinite(n)) g.sum += n;
    g.records.push(r);
    map.set(name, g);
  }
  return [...map.values()].sort((a, b) => (keys.sumKey ? b.sum - a.sum : 0) || b.count - a.count);
}

function summary(keys, list) {
  const table = el('table');
  const head = el('thead');
  const hr = el('tr');
  hr.append(el('th', '', keys.groupKey || 'Group'), el('th', 'num', 'Records'));
  if (keys.sumKey) hr.append(el('th', 'num', keys.sumKey));
  hr.append(el('th', 'meter', ''));
  head.append(hr);
  const tbody = el('tbody');
  const most = Math.max(1e-9, ...list.map((g) => (keys.sumKey ? Math.abs(g.sum) : g.count)));
  for (const g of list) {
    const tr = el('tr');
    tr.append(priv(el('td', 'group', g.name)), el('td', 'num', String(g.count)));
    if (keys.sumKey) tr.append(priv(el('td', 'num', sumText(g.sum))));
    const meter = el('td', 'meter');
    const bar = el('span');
    bar.style.width = `${((keys.sumKey ? Math.abs(g.sum) : g.count) / most) * 100}%`;
    meter.append(bar);
    meter.setAttribute('aria-hidden', 'true');
    tr.append(meter);
    tbody.append(tr);
  }
  const foot = el('tfoot');
  const fr = el('tr');
  fr.append(el('td', '', 'Total'), el('td', 'num', String(records.length)));
  if (keys.sumKey) fr.append(priv(el('td', 'num', sumText(list.reduce((s, g) => s + g.sum, 0)))));
  fr.append(el('td'));
  foot.append(fr);
  table.append(head, tbody, foot);
  return table;
}

function editor(record, keys, button) {
  const input = el('input');
  input.dataset.dashPrivate = '';
  input.value = text(record.fields?.[keys.editKey]);
  input.setAttribute('aria-label', `New ${keys.editKey}`);
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    if (save && input.value !== text(record.fields?.[keys.editKey]))
      void saveField(record, keys.editKey, input.value);
    else render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  button.replaceWith(input);
  input.focus();
}

function recordList(keys, list) {
  const parts = [];
  for (const g of list) {
    const h = el('h3');
    h.append(
      priv(el('b', '', g.name)),
      el('span', '', keys.sumKey ? `${g.count} · ${sumText(g.sum)}` : String(g.count)),
    );
    const ol = el('ol');
    for (const r of g.records) {
      const li = el('li');
      li.append(priv(el('span', 'name', text(r.fields?.[keys.titleKey]) || 'Unnamed record')));
      const n = r.fields?.[keys.sumKey];
      li.append(priv(el('span', 'amount', keys.sumKey && typeof n === 'number' ? sumText(n) : '')));
      if (keys.editKey) {
        const edit = el('button', 'edit', text(r.fields?.[keys.editKey]) || `Set ${keys.editKey}`);
        edit.type = 'button';
        edit.dataset.dashPrivate = '';
        edit.setAttribute('aria-label', `Edit ${keys.editKey}`);
        edit.addEventListener('click', () => editor(r, keys, edit));
        li.append(edit);
      }
      ol.append(li);
    }
    parts.push(h, ol);
  }
  return parts;
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  if (records.length === 0)
    return body.replaceChildren(el('p', 'empty', 'No records in this view.'));
  const keys = fieldsInUse();
  const list = groups(keys);
  if (view === 'summary') body.replaceChildren(summary(keys, list));
  else body.replaceChildren(...recordList(keys, list));
}

async function load() {
  const { base, table, view: viewId } = target();
  if (base === '' || table === '') {
    body.replaceChildren();
    return say('Paste the link of an Airtable table or view in settings.');
  }
  try {
    const all = [];
    let offset = '';
    // Up to 300 records: three pages of 100.
    for (let i = 0; i < 3; i += 1) {
      const params = new URLSearchParams({ pageSize: '100' });
      if (viewId !== '') params.set('view', viewId);
      if (offset !== '') params.set('offset', offset);
      const res = await dash.fetch(
        `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}?${params}`,
        {
          headers: AUTH,
        },
      );
      if (!res.ok) throw Object.assign(new Error('airtable'), { status: res.status });
      const page = /** @type {any} */ (/** @type {any} */ (await res.json()));
      all.push(...(page.records ?? []));
      offset = typeof page.offset === 'string' ? page.offset : '';
      if (offset === '') break;
    }
    records = all;
    title.textContent = /^tbl/.test(table) ? 'Airtable' : table;
    say(offset !== '' ? 'Showing the first 300 records.' : '');
    render();
  } catch (err) {
    dash.log('Airtable call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

async function saveField(record, field, value) {
  const { base, table } = target();
  const trimmed = value.trim();
  try {
    const res = await dash.fetch(
      `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}/${encodeURIComponent(record.id)}`,
      {
        method: 'PATCH',
        headers: { ...AUTH, 'content-type': 'application/json' },
        body: JSON.stringify({
          fields: { [field]: trimmed === '' ? null : trimmed },
          typecast: true,
        }),
      },
    );
    if (!res.ok) throw Object.assign(new Error('airtable'), { status: res.status });
    const updated = /** @type {any} */ (/** @type {any} */ (await res.json()));
    records = records.map((r) =>
      r.id === record.id ? { ...r, fields: updated.fields ?? r.fields } : r,
    );
    say(`Saved ${field}.`);
  } catch (err) {
    say(problem(err));
  }
  render();
}

function schedule() {
  const seconds = EVERY[String(dash.props.every)] ?? 3600;
  if (seconds === every) return void load();
  every = seconds;
  stop();
  stop = dash.refresh(seconds, load);
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'summary';
    render();
  });
document.getElementById('reload').addEventListener('click', () => void load());
schedule();
dash.onProps(schedule);
