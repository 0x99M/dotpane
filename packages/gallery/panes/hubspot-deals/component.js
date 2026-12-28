// Open HubSpot deals in one pipeline, by stage, every 10 minutes: the stages come from the
// pipelines API (read once an hour), the deals from the CRM search API.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.hubapi.com/crm/v3/';
const HEADERS = {
  authorization: 'Bearer {{secrets.HUBSPOT_TOKEN}}',
  'content-type': 'application/json',
};
const MAX_PAGES = 5;
let pipelines = null;
let pipelinesAt = 0;

class Answer extends Error {}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `HubSpot answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the token and its deal scopes' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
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

async function load() {
  const wanted = String(dash.props.pipeline ?? '')
    .trim()
    .toLowerCase();
  const currency = String(dash.props.currency || 'USD')
    .trim()
    .toUpperCase();
  try {
    if (!pipelines || Date.now() - pipelinesAt > 3_600_000) {
      const body = await call('pipelines/deals');
      pipelines = (Array.isArray(body?.results) ? body.results : []).sort(
        (a, b) => a.displayOrder - b.displayOrder,
      );
      pipelinesAt = Date.now();
    }
    const pipeline =
      pipelines.find(
        (p) => String(p.id).toLowerCase() === wanted || String(p.label).toLowerCase() === wanted,
      ) ?? pipelines[0];
    if (!pipeline) {
      note.textContent = 'No deal pipelines in this HubSpot account.';
      return;
    }
    const stages = [...(pipeline.stages ?? [])]
      .filter((s) => !s.archived)
      .sort((a, b) => a.displayOrder - b.displayOrder);
    const closed = stages.filter((s) => String(s.metadata?.isClosed) === 'true').map((s) => s.id);
    const deals = [];
    let after = '';
    let total = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      /** @type {any[]} */
      const filters = [{ propertyName: 'pipeline', operator: 'EQ', value: pipeline.id }];
      if (closed.length)
        filters.push({ propertyName: 'dealstage', operator: 'NOT_IN', values: closed });
      const body = await call('objects/deals/search', {
        method: 'POST',
        body: JSON.stringify({
          filterGroups: [{ filters }],
          properties: ['dealname', 'amount', 'dealstage'],
          limit: 200,
          ...(after ? { after } : {}),
        }),
      });
      deals.push(...(Array.isArray(body?.results) ? body.results : []));
      total = Number(body?.total) || deals.length;
      after = body?.paging?.next?.after ? String(body.paging.next.after) : '';
      if (!after) break;
    }
    const sums = new Map(stages.map((s) => [s.id, { n: 0, amount: 0 }]));
    let all = 0;
    for (const d of deals) {
      const sum = sums.get(d.properties?.dealstage);
      if (!sum) continue;
      const amount = Number(d.properties?.amount) || 0;
      sum.n += 1;
      sum.amount += amount;
      all += amount;
    }
    $('pipeline').textContent = String(pipeline.label || 'Pipeline');
    $('count').textContent = `${String(total)} open`;
    $('total').textContent = `${money(all, currency)}${after ? '+' : ''}`;
    const open = stages.filter((s) => !closed.includes(s.id));
    const top = Math.max(...open.map((s) => sums.get(s.id).amount), 1);
    $('stages').replaceChildren(
      ...open.map((s) => {
        const sum = sums.get(s.id);
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'main';
        name.textContent = `${String(s.label)} · ${String(sum.n)}`;
        const amount = document.createElement('span');
        amount.className = 'amount';
        amount.dataset.dashPrivate = '';
        amount.textContent = money(sum.amount, currency);
        const fill = document.createElement('span');
        fill.className = 'fill';
        fill.style.width = `${String(Math.max((sum.amount / top) * 100, sum.n ? 2 : 0))}%`;
        li.append(name, amount, fill);
        return li;
      }),
    );
    note.textContent = `${after ? 'First 1,000 deals · ' : ''}Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach HubSpot (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(load);
