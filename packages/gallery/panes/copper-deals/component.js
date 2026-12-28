// Shows the open opportunities of a Copper pipeline every 10 minutes, biggest first, with the
// pipeline's total open value. Pipelines and their stages are read once an hour.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.copper.com/developer_api/v1/';
const MAX_PAGES = 3;
const PAGE = 200;
let pipelines = null;
let pipelinesAt = 0;

class Answer extends Error {}

function headers() {
  return {
    'x-pw-accesstoken': '{{secrets.COPPER_TOKEN}}',
    'x-pw-application': 'developer_api',
    'x-pw-useremail': String(dash.props.email ?? '').trim(),
    'content-type': 'application/json',
  };
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: headers() });
  if (!res.ok)
    throw new Answer(
      `Copper answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and the email in settings' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function money(amount) {
  const currency = String(dash.props.currency || 'USD')
    .trim()
    .toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${new Intl.NumberFormat().format(Math.round(amount))} ${currency}`;
  }
}

/** Copper close dates look like "1/16/2017" (month/day/year). */
function closeDate(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(String(text ?? ''));
  return m ? new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2])) : null;
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  if (['name', 'value'].includes(cls)) el.dataset.dashPrivate = '';
  el.textContent = text;
  return el;
}

async function load() {
  if (!String(dash.props.email ?? '').trim()) {
    note.textContent = 'Add your Copper login email in settings.';
    return;
  }
  const wanted = String(dash.props.pipeline ?? '')
    .trim()
    .toLowerCase();
  try {
    if (!pipelines || Date.now() - pipelinesAt > 3_600_000) {
      const body = await call('pipelines');
      pipelines = Array.isArray(body) ? body.filter((p) => Number.isInteger(p?.id)) : [];
      pipelinesAt = Date.now();
    }
    const pipeline = wanted
      ? pipelines.find((p) => String(p.id) === wanted || String(p.name).toLowerCase() === wanted)
      : pipelines[0];
    if (!pipeline) {
      note.textContent = wanted
        ? `No pipeline called "${String(dash.props.pipeline)}".`
        : 'No pipelines in this Copper account.';
      $('list').replaceChildren();
      return;
    }
    $('pipeline').textContent = String(pipeline.name || 'Pipeline');
    const stages = new Map(
      (Array.isArray(pipeline.stages) ? pipeline.stages : []).map((s) => [s.id, String(s.name)]),
    );
    const opps = [];
    let more = false;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await call('opportunities/search', {
        method: 'POST',
        body: JSON.stringify({
          page_number: page,
          page_size: PAGE,
          sort_by: 'monetary_value',
          sort_direction: 'desc',
          pipeline_ids: [pipeline.id],
          status_ids: [0],
        }),
      });
      const list = Array.isArray(body) ? body : [];
      opps.push(...list);
      more = list.length === PAGE;
      if (!more) break;
    }
    const plus = more ? '+' : '';
    const total = opps.reduce((s, o) => s + (Number(o.monetary_value) || 0), 0);
    $('total').textContent = `${money(total)}${plus}`;
    $('count').textContent = `${String(opps.length)}${plus} open`;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const rows = opps.slice(0, 50).map((o) => {
      const li = document.createElement('li');
      const close = closeDate(o.close_date);
      const meta = span(
        'meta',
        [
          o.company_name ? String(o.company_name) : '',
          stages.get(o.pipeline_stage_id) ?? '',
          close
            ? `closes ${close.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
            : '',
        ]
          .filter(Boolean)
          .join(' · ') || 'No details',
      );
      if (close && close < today) meta.append(span('late', 'overdue'));
      li.append(
        span('name', String(o.name || 'Untitled opportunity')),
        span('value', money(Number(o.monetary_value) || 0)),
        meta,
      );
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No open opportunities in this pipeline.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Copper (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(() => {
  pipelines = null;
  void load();
});
