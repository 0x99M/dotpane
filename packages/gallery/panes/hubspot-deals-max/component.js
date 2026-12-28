// Your HubSpot deal pipeline in depth every 10 minutes: open and weighted value by stage, deals
// closing this month, and a list of open deals where you can move one to another stage.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.hubapi.com/crm/v3/';
const HEADERS = {
  authorization: 'Bearer {{secrets.HUBSPOT_TOKEN}}',
  'content-type': 'application/json',
};
const MAX_PAGES = 5;
const TABS = ['stages', 'month', 'deals'];
let pipelines = null;
let pipelinesAt = 0;
let tab = 'stages';
let view = null;

class Answer extends Error {}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `HubSpot answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the token and its deal scopes' : ''}.`,
    );
  return res.status === 204 ? null : /** @type {Promise<any>} */ (res.json());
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

async function load() {
  const wanted = String(dash.props.pipeline ?? '')
    .trim()
    .toLowerCase();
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
    for (let page = 0; page < MAX_PAGES; page += 1) {
      /** @type {any[]} */
      const filters = [{ propertyName: 'pipeline', operator: 'EQ', value: pipeline.id }];
      if (closed.length)
        filters.push({ propertyName: 'dealstage', operator: 'NOT_IN', values: closed });
      const body = await call('objects/deals/search', {
        method: 'POST',
        body: JSON.stringify({
          filterGroups: [{ filters }],
          properties: ['dealname', 'amount', 'dealstage', 'closedate'],
          sorts: [{ propertyName: 'amount', direction: 'DESCENDING' }],
          limit: 200,
          ...(after ? { after } : {}),
        }),
      });
      deals.push(...(Array.isArray(body?.results) ? body.results : []));
      after = body?.paging?.next?.after ? String(body.paging.next.after) : '';
      if (!after) break;
    }
    view = { pipeline, stages, closed, deals, partial: after !== '' };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach HubSpot (${String(err?.code ?? 'error')}).`;
  }
}

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!view) return;
  const { pipeline, stages, closed, deals, partial } = view;
  const stageOf = new Map(stages.map((s) => [s.id, s]));
  const prob = (d) => Number(stageOf.get(d.properties?.dealstage)?.metadata?.probability) || 0;
  const amount = (d) => Number(d.properties?.amount) || 0;
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
  const closing = deals.filter((d) => {
    const t = Date.parse(d.properties?.closedate);
    return t >= monthStart && t < monthEnd;
  });
  const plus = partial ? '+' : '';
  $('pipeline').textContent = String(pipeline.label || 'Pipeline');
  $('count').textContent = `${String(deals.length)}${plus} open deals`;
  $('open').textContent = `${money(deals.reduce((s, d) => s + amount(d), 0))}${plus}`;
  $('weighted').textContent = `${money(deals.reduce((s, d) => s + amount(d) * prob(d), 0))}${plus}`;
  $('month').textContent =
    `${String(closing.length)} · ${money(closing.reduce((s, d) => s + amount(d), 0))}`;

  let rows;
  if (tab === 'stages') {
    const open = stages.filter((s) => !closed.includes(s.id));
    const sums = open.map((s) => {
      const mine = deals.filter((d) => d.properties?.dealstage === s.id);
      const full = mine.reduce((sum, d) => sum + amount(d), 0);
      return { s, n: mine.length, full, weighted: full * (Number(s.metadata?.probability) || 0) };
    });
    const top = Math.max(...sums.map((x) => x.full), 1);
    rows = sums.map(({ s, n, full, weighted }) => {
      const li = document.createElement('li');
      const p = Math.round((Number(s.metadata?.probability) || 0) * 100);
      li.append(
        span('main', `${String(s.label)} · ${String(n)}`),
        priv(span('amount', `${money(full)} → ${money(weighted)}`)),
      );
      const fill = span('fill', '');
      fill.style.width = `${String(Math.max((full / top) * 100, n ? 2 : 0))}%`;
      const weightedFill = span('fill weighted', '');
      weightedFill.style.width = `${String((weighted / top) * 100)}%`;
      li.append(fill, weightedFill, span('meta', `${String(p)}% likely to close`));
      li.classList.add('stage');
      return li;
    });
    $('list').classList.add('bars');
  } else {
    $('list').classList.remove('bars');
    const list =
      tab === 'month'
        ? [...closing].sort(
            (a, b) => Date.parse(a.properties.closedate) - Date.parse(b.properties.closedate),
          )
        : deals;
    rows = list.slice(0, 100).map((d) => dealRow(d, stages, closed, stageOf, amount));
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = tab === 'month' ? 'No open deals close this month.' : 'No open deals.';
    rows = [li];
  }
  $('list').replaceChildren(...rows);
  note.textContent = `Weighted = amount × stage probability · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function dealRow(d, stages, closed, stageOf, amount) {
  const li = document.createElement('li');
  const close = Date.parse(d.properties?.closedate);
  const stage = stageOf.get(d.properties?.dealstage);
  li.append(
    priv(span('main', String(d.properties?.dealname || 'Untitled deal'))),
    priv(span('amount', money(amount(d)))),
    span(
      'meta',
      `${String(stage?.label ?? 'Unknown stage')}${Number.isFinite(close) ? ` · closes ${new Date(close).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}`,
    ),
  );
  if (tab !== 'deals') return li;
  const move = document.createElement('div');
  move.className = 'move';
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Stage for ${String(d.properties?.dealname || 'deal')}`);
  for (const s of stages) {
    const option = document.createElement('option');
    option.value = s.id;
    option.textContent = `${String(s.label)}${closed.includes(s.id) ? ' (closed)' : ''}`;
    option.selected = s.id === d.properties?.dealstage;
    select.append(option);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Move';
  button.disabled = true;
  select.addEventListener('change', () => {
    button.disabled = select.value === d.properties?.dealstage;
  });
  button.addEventListener('click', () => void moveDeal(d, select.value, button));
  move.append(select, button);
  li.append(move);
  return li;
}

async function moveDeal(deal, stageId, button) {
  if (!/^\d+$/u.test(String(deal.id)) || !view?.stages.some((s) => s.id === stageId)) return;
  button.disabled = true;
  button.textContent = 'Moving…';
  try {
    await call(`objects/deals/${String(deal.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ properties: { dealstage: stageId } }),
    });
    note.textContent = `Moved ${String(deal.properties?.dealname || 'the deal')}.`;
    await load();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach HubSpot (${String(err?.code ?? 'error')}).`;
    button.disabled = false;
    button.textContent = 'Move';
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(600, load);
dash.onProps(() => {
  pipelines = null;
  void load();
});
