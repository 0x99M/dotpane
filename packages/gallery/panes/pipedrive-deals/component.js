// Shows a Pipedrive pipeline's open deals per stage every 10 minutes: how many deals sit in each
// stage and what they are worth. Pipelines and stages are read once an hour.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.pipedrive.com/api/v2';
const HEADERS = { 'x-api-token': '{{secrets.PIPEDRIVE_TOKEN}}', accept: 'application/json' };
const MAX_PAGES = 3;
let meta = null;
let metaAt = 0;

class Answer extends Error {}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Pipedrive answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

/** Follows next_cursor for up to MAX_PAGES pages. */
async function all(path) {
  const out = [];
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = await get(`${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...(Array.isArray(body?.data) ? body.data : []));
    cursor = String(body?.additional_data?.next_cursor ?? '');
    if (!cursor) return { list: out, more: false };
  }
  return { list: out, more: true };
}

function money(amount, currency) {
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

function span(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}

async function load() {
  const wanted = String(dash.props.pipeline ?? '')
    .trim()
    .toLowerCase();
  try {
    if (!meta || Date.now() - metaAt > 3_600_000) {
      const [pipelines, stages] = await Promise.all([
        all('/pipelines?limit=500'),
        all('/stages?limit=500&sort_by=order_nr'),
      ]);
      meta = {
        pipelines: pipelines.list
          .filter((p) => p && !p.is_deleted && Number.isInteger(p.id))
          .sort((a, b) => (a.order_nr ?? 0) - (b.order_nr ?? 0)),
        stages: stages.list.filter((s) => s && !s.is_deleted && Number.isInteger(s.id)),
      };
      metaAt = Date.now();
    }
    const pipeline =
      meta.pipelines.find(
        (p) => String(p.id) === wanted || String(p.name).toLowerCase() === wanted,
      ) ?? (wanted ? undefined : meta.pipelines[0]);
    if (!pipeline) {
      $('pipeline').textContent = 'Pipedrive deals';
      note.textContent = wanted
        ? `No pipeline called "${String(dash.props.pipeline)}".`
        : 'No pipelines in this Pipedrive account.';
      $('list').replaceChildren();
      return;
    }
    $('pipeline').textContent = String(pipeline.name || 'Pipeline');
    const stages = meta.stages
      .filter((s) => s.pipeline_id === pipeline.id)
      .sort((a, b) => (a.order_nr ?? 0) - (b.order_nr ?? 0));
    const { list: deals, more } = await all(
      `/deals?status=open&pipeline_id=${String(pipeline.id)}&limit=500`,
    );

    // Amounts are added up in the currency most deals use; others are only counted.
    const byCurrency = new Map();
    for (const d of deals) byCurrency.set(d.currency, (byCurrency.get(d.currency) ?? 0) + 1);
    const currency = String([...byCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'USD');
    const others = deals.filter((d) => d.currency !== currency).length;
    const per = new Map(stages.map((s) => [s.id, { n: 0, v: 0 }]));
    let total = 0;
    for (const d of deals) {
      const g = per.get(d.stage_id);
      if (!g) continue;
      g.n += 1;
      if (d.currency === currency) {
        g.v += Number(d.value) || 0;
        total += Number(d.value) || 0;
      }
    }
    $('total').textContent = money(total, currency);
    $('summary').textContent = `${String(deals.length)}${more ? '+' : ''} open deals`;
    const top = Math.max(1, ...[...per.values()].map((g) => g.v));
    const rows = stages.map((s) => {
      const g = per.get(s.id);
      const li = document.createElement('li');
      const fill = span('fill', '');
      fill.style.width = `${String(Math.max(1, Math.round((g.v / top) * 100)))}%`;
      li.append(
        span('name', String(s.name || 'Stage')),
        span('value', money(g.v, currency)),
        span('deals', `${String(g.n)} ${g.n === 1 ? 'deal' : 'deals'}`),
        fill,
      );
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'This pipeline has no stages.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent =
      (others ? `${String(others)} deals in other currencies not added · ` : '') +
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Pipedrive (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(() => void load());
