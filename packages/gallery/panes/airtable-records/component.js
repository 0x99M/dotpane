// Lists the records of an Airtable table or view: a title field and a few more under it. It
// refreshes every hour by default, because Airtable's Free plan allows 1,000 API calls a month.
const list = document.getElementById('list');
const title = document.getElementById('title');
const count = document.getElementById('count');
const message = document.getElementById('message');
const EVERY = {
  'Every hour': 3600,
  'Every 15 minutes': 900,
  'Every 5 minutes': 300,
};

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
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
  if (status === 429) return 'Airtable says the API limit is reached; try a slower refresh.';
  return `Airtable answered ${status}.`;
}

/** Base, table and view from a link like airtable.com/appX/tblY/viwZ, or from the props. */
function target() {
  const link = String(dash.props.link ?? '');
  const base = link.match(/app[A-Za-z0-9]{14}/)?.[0] ?? '';
  const table = link.match(/tbl[A-Za-z0-9]{14}/)?.[0] ?? String(dash.props.table ?? '').trim();
  const view = link.match(/viw[A-Za-z0-9]{14}/)?.[0] ?? '';
  return { base, table, view };
}

let stop = () => undefined;
let every = 0;

async function load() {
  const { base, table, view } = target();
  if (base === '' || table === '') {
    list.replaceChildren();
    return say('Paste the link of an Airtable table or view in settings.');
  }
  const params = new URLSearchParams({
    pageSize: '100',
    maxRecords: '100',
    cellFormat: 'string',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    userLocale: (navigator.language || 'en-us').toLowerCase(),
  });
  if (view !== '') params.set('view', view);
  try {
    const res = await dash.fetch(
      `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}?${params}`,
      { headers: { authorization: 'Bearer {{secrets.AIRTABLE_TOKEN}}' } },
    );
    if (!res.ok) return say(statusText(res.status));
    /** @type {{ records: { id: string, createdTime: string, fields: Record<string, string> }[], offset?: string }} */
    const page = /** @type {any} */ (/** @type {any} */ (await res.json()));
    const records = page.records ?? [];
    const keys = [];
    for (const r of records)
      for (const k of Object.keys(r.fields ?? {})) if (!keys.includes(k)) keys.push(k);
    const wantedTitle = String(dash.props.titleField ?? '').trim();
    const titleKey = keys.includes(wantedTitle)
      ? wantedTitle
      : keys.includes('Name')
        ? 'Name'
        : keys[0];
    const wanted = Array.isArray(dash.props.fields)
      ? dash.props.fields.map((s) => String(s).trim()).filter(Boolean)
      : [];
    const shown = wanted.length > 0 ? wanted : keys.filter((k) => k !== titleKey).slice(0, 2);
    title.textContent = /^tbl/.test(table) ? 'Airtable' : table;
    count.textContent = `${records.length}${page.offset ? '+' : ''} records`;
    say(records.length === 0 ? 'No records in this view.' : '');
    list.replaceChildren(
      ...records.map((r) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.dataset.dashPrivate = '';
        name.className = 'name';
        name.textContent = String(r.fields?.[titleKey] ?? '') || 'Unnamed record';
        const fields = document.createElement('span');
        fields.className = 'fields';
        for (const key of shown) {
          const value = r.fields?.[key];
          if (value === undefined || value === null || String(value) === '') continue;
          const field = document.createElement('span');
          field.dataset.dashPrivate = '';
          field.className = 'field';
          const label = document.createElement('b');
          label.textContent = `${key} `;
          const text = document.createElement('span');
          text.textContent = String(value);
          field.append(label, text);
          fields.append(field);
        }
        li.append(name);
        if (fields.childElementCount > 0) li.append(fields);
        return li;
      }),
    );
  } catch (err) {
    dash.log('Airtable call failed:', err?.code ?? err);
    say(problem(err));
  }
}

function schedule() {
  const seconds = EVERY[String(dash.props.every)] ?? 3600;
  if (seconds === every) return void load();
  every = seconds;
  stop();
  stop = dash.refresh(seconds, load);
}

document.getElementById('reload').addEventListener('click', () => void load());
schedule();
dash.onProps(schedule);
