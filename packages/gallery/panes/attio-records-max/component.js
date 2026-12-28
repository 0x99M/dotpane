// Your Attio deal pipeline every 10 minutes: value and count per stage, open deals by value, recent
// wins and win rate, and a note you can add to any deal without leaving the canvas.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.attio.com/v2/';
const HEADERS = {
  authorization: 'Bearer {{secrets.ATTIO_TOKEN}}',
  'content-type': 'application/json',
};
const SLUG = /^[a-z0-9_-]{1,64}$/iu;
const UUID = /^[0-9a-f-]{36}$/iu;
const TABS = ['stages', 'open', 'won'];
const PAGE = 500;
const MAX_PAGES = 2;
let statuses = null;
let statusesKey = '';
let statusesAt = 0;
let tab = 'stages';
let view = null;
let noting = '';

class Answer extends Error {}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      res.status === 404
        ? 'Attio answered 404 — check the object and stage attribute in settings.'
        : `Attio answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and its scopes' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function slug(name, fallback) {
  const v = String(dash.props[name] ?? '').trim();
  return SLUG.test(v) ? v : fallback;
}

function first(record, attr) {
  const list = record?.values?.[attr];
  return Array.isArray(list) ? list[0] : undefined;
}

function money(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: Math.abs(amount) >= 1e6 ? 'compact' : 'standard',
      maximumFractionDigits: Math.abs(amount) >= 1e6 ? 1 : 0,
    }).format(amount);
  } catch {
    return `${new Intl.NumberFormat().format(Math.round(amount))} ${currency}`;
  }
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function button(text, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `small ${cls}`;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

async function load() {
  const object = slug('object', 'deals');
  const stageAttr = slug('stage', 'stage');
  const valueAttr = slug('value', 'value');
  $('title').textContent = `Attio · ${object}`;
  try {
    const key = `${object}/${stageAttr}`;
    if (!statuses || statusesKey !== key || Date.now() - statusesAt > 3_600_000) {
      const body = await call(`objects/${object}/attributes/${stageAttr}/statuses`);
      statuses = (Array.isArray(body?.data) ? body.data : []).filter((s) => !s.is_archived);
      statusesKey = key;
      statusesAt = Date.now();
    }
    const records = [];
    let more = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = await call(`objects/${object}/records/query`, {
        method: 'POST',
        body: JSON.stringify({
          sorts: [{ attribute: 'created_at', direction: 'desc' }],
          limit: PAGE,
          offset: page * PAGE,
        }),
      });
      const data = Array.isArray(body?.data) ? body.data : [];
      records.push(...data);
      more = data.length === PAGE;
      if (!more) break;
    }
    const deals = records.map((r) => {
      const status = first(r, stageAttr)?.status;
      const value = first(r, valueAttr);
      const name = first(r, 'name');
      return {
        id: String(r?.id?.record_id ?? ''),
        name: String(name?.value || name?.full_name || '').trim() || 'Untitled deal',
        statusId: String(status?.id?.status_id ?? ''),
        stage: String(status?.title ?? ''),
        value: Number(value?.currency_value) || 0,
        currency: String(value?.currency_code || ''),
        created: Date.parse(r?.created_at),
        changed: Date.parse(first(r, stageAttr)?.active_from),
      };
    });
    view = { object, deals, more };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Attio (${String(err?.code ?? 'error')}).`;
  }
}

function kindOf(status) {
  if (status?.celebration_enabled) return 'won';
  if (/lost|closed lost|dead/iu.test(String(status?.title ?? ''))) return 'lost';
  return 'open';
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!view) return;
  const { deals, more } = view;
  const kinds = new Map(statuses.map((s) => [String(s.id?.status_id), kindOf(s)]));
  const kind = (d) => kinds.get(d.statusId) ?? 'open';
  const currencies = new Map();
  for (const d of deals)
    if (d.currency) currencies.set(d.currency, (currencies.get(d.currency) ?? 0) + 1);
  const currency =
    [...currencies.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ||
    String(dash.props.currency || 'USD').toUpperCase();
  const amount = (d) => (d.currency && d.currency !== currency ? 0 : d.value);
  const open = deals.filter((d) => kind(d) === 'open');
  const won = deals.filter((d) => kind(d) === 'won');
  const lost = deals.filter((d) => kind(d) === 'lost');
  const plus = more ? '+' : '';
  $('count').textContent = `${String(deals.length)}${plus} records`;
  $('open').textContent = money(
    open.reduce((s, d) => s + amount(d), 0),
    currency,
  );
  $('deals').textContent = `${String(open.length)}${plus}`;
  $('won').textContent = money(
    won.reduce((s, d) => s + amount(d), 0),
    currency,
  );
  $('rate').textContent =
    won.length + lost.length
      ? `${String(Math.round((won.length / (won.length + lost.length)) * 100))}%`
      : '–';

  let rows;
  if (tab === 'stages') {
    const sums = statuses.map((s) => {
      const mine = deals.filter((d) => d.statusId === String(s.id?.status_id));
      return { s, n: mine.length, v: mine.reduce((sum, d) => sum + amount(d), 0) };
    });
    const none = deals.filter((d) => !d.statusId);
    if (none.length)
      sums.push({
        s: { title: 'No stage' },
        n: none.length,
        v: none.reduce((sum, d) => sum + amount(d), 0),
      });
    const top = Math.max(1, ...sums.map((x) => x.v));
    rows = sums.map(({ s, n, v }) => {
      const li = document.createElement('li');
      const fill = span('fill', '');
      fill.style.width = `${String(Math.max(n ? 2 : 0, (v / top) * 100))}%`;
      li.append(
        span('main', String(s.title || 'Stage')),
        priv(span('amount', money(v, currency))),
        fill,
        span('meta', `${String(n)} ${n === 1 ? 'record' : 'records'}`),
      );
      return li;
    });
  } else if (tab === 'open') {
    rows = [...open]
      .sort((a, b) => b.value - a.value)
      .slice(0, 100)
      .map((d) => dealRow(d, currency));
  } else {
    rows = [...won]
      .sort((a, b) => (b.changed || b.created) - (a.changed || a.created))
      .slice(0, 100)
      .map((d) => dealRow(d, currency));
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = tab === 'won' ? 'No won deals yet.' : 'Nothing here yet.';
    rows = [li];
  }
  $('list').replaceChildren(...rows);
  if (!noting)
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function dealRow(d, currency) {
  const li = document.createElement('li');
  const since = Number.isFinite(d.changed)
    ? ` · since ${new Date(d.changed).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
    : '';
  li.append(
    priv(span('main', d.name)),
    priv(span('amount', money(d.value, d.currency || currency))),
    span('meta', `${d.stage || 'No stage'}${since}`),
  );
  if (!UUID.test(d.id)) return li;
  const act = document.createElement('div');
  act.className = 'act';
  if (noting !== d.id) {
    act.append(
      button('Add note', '', () => {
        noting = d.id;
        render();
      }),
    );
  } else {
    const title = document.createElement('input');
    title.type = 'text';
    title.maxLength = 200;
    title.value = `Note on ${d.name}`.slice(0, 200);
    title.setAttribute('aria-label', 'Note title');
    const text = document.createElement('textarea');
    text.maxLength = 5000;
    text.placeholder = 'What happened?';
    text.setAttribute('aria-label', 'Note text');
    const save = button('Save note', 'go', () => void addNote(d, title, text, save));
    act.append(
      title,
      text,
      save,
      button('Cancel', '', () => {
        noting = '';
        render();
      }),
    );
  }
  li.append(act);
  return li;
}

async function addNote(d, title, text, save) {
  const content = text.value.trim();
  if (!content) {
    note.textContent = 'Write something first.';
    return;
  }
  save.disabled = true;
  save.textContent = 'Saving…';
  try {
    await call('notes', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          parent_object: view.object,
          parent_record_id: d.id,
          title: title.value.trim() || 'Note',
          format: 'plaintext',
          content,
        },
      }),
    });
    noting = '';
    render();
    note.textContent = `Note added to ${d.name}.`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Attio (${String(err?.code ?? 'error')}).`;
    save.disabled = false;
    save.textContent = 'Save note';
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    noting = '';
    render();
  });

dash.refresh(600, load);
dash.onProps(() => {
  statuses = null;
  void load();
});
