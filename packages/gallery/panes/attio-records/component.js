// Lists the 25 newest records of an Attio object every 10 minutes: companies with their domain,
// people with their job and email, deals with their stage and value.
const $ = (id) => document.getElementById(id);
const note = $('note');
const OBJECTS = ['companies', 'people', 'deals'];
const LABELS = { companies: 'Companies', people: 'People', deals: 'Deals' };

class Answer extends Error {}

/** The first active value of an attribute, or undefined. */
function first(record, slug) {
  const list = record?.values?.[slug];
  return Array.isArray(list) ? list[0] : undefined;
}

function nameOf(record) {
  const v = first(record, 'name');
  return String(v?.full_name || v?.value || '').trim() || 'Unnamed';
}

function money(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: String(currency || 'USD'),
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return new Intl.NumberFormat().format(Math.round(value));
  }
}

function detailOf(object, record) {
  if (object === 'companies') {
    const domain = first(record, 'domains')?.domain;
    const place = first(record, 'primary_location')?.locality;
    return [domain, place].filter(Boolean).map(String).join(' · ') || 'No domain';
  }
  if (object === 'people') {
    const email = first(record, 'email_addresses')?.email_address;
    const job = first(record, 'job_title')?.value;
    return [job, email].filter(Boolean).map(String).join(' · ') || 'No email';
  }
  const stage = first(record, 'stage')?.status?.title;
  const value = first(record, 'value');
  const parts = [stage ? String(stage) : 'No stage'];
  if (value && Number.isFinite(Number(value.currency_value)))
    parts.push(money(Number(value.currency_value), value.currency_code));
  return parts.join(' · ');
}

function ago(iso) {
  const t = Date.parse(iso);
  const s = (Date.now() - t) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 3600) return `${String(Math.max(1, Math.floor(s / 60)))} min`;
  if (s < 86400) return `${String(Math.floor(s / 3600))} h`;
  if (s < 86400 * 60) return `${String(Math.floor(s / 86400))} d`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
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

async function load() {
  const object = OBJECTS.includes(String(dash.props.object))
    ? String(dash.props.object)
    : 'companies';
  $('title').textContent = `Attio · ${LABELS[object]}`;
  try {
    const res = await dash.fetch(`https://api.attio.com/v2/objects/${object}/records/query`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.ATTIO_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ sorts: [{ attribute: 'created_at', direction: 'desc' }], limit: 25 }),
    });
    if (!res.ok)
      throw new Answer(
        `Attio answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and its scopes' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    const records = Array.isArray(body?.data) ? body.data : [];
    $('count').textContent = `${String(records.length)} newest`;
    const rows = records.map((r) => {
      const li = document.createElement('li');
      li.append(
        priv(span('name', nameOf(r))),
        span('age', ago(r.created_at)),
        priv(span('detail', detailOf(object, r))),
      );
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = `No ${object} yet.`;
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Attio (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(() => void load());
