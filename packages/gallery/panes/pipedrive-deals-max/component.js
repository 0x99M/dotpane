// A Pipedrive pipeline in depth every 10 minutes: open and weighted value per stage, deals won and
// lost this month, rotting deals, and a list where a deal can be moved to another stage.
// Pipelines and stages are read once an hour.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.pipedrive.com/api/v2';
const HEADERS = {
  'x-api-token': '{{secrets.PIPEDRIVE_TOKEN}}',
  accept: 'application/json',
  'content-type': 'application/json',
};
const MAX_PAGES = 3;
const DAY = 86_400_000;
const TABS = ['stages', 'deals', 'closed'];
let tab = 'stages';
let meta = null;
let metaAt = 0;
let view = null;

class Answer extends Error {}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Pipedrive answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function all(path) {
  const out = [];
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = await call(`${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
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
      notation: Math.abs(amount) >= 100_000 ? 'compact' : 'standard',
      maximumFractionDigits: Math.abs(amount) >= 100_000 ? 1 : 0,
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

const day = (iso) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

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
      view = null;
      $('pipeline').textContent = 'Pipedrive pipeline';
      note.textContent = wanted
        ? `No pipeline called "${String(dash.props.pipeline)}".`
        : 'No pipelines in this Pipedrive account.';
      $('list').replaceChildren();
      return;
    }
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const since = start.toISOString().replace(/\.\d{3}Z$/u, 'Z');
    const id = String(pipeline.id);
    const [open, closed] = await Promise.all([
      all(`/deals?status=open&pipeline_id=${id}&limit=500`),
      all(
        `/deals?status=won,lost&pipeline_id=${id}&updated_since=${encodeURIComponent(since)}&sort_by=update_time&sort_direction=desc&limit=500`,
      ),
    ]);
    const inMonth = (iso) => Number.isFinite(Date.parse(iso)) && Date.parse(iso) >= +start;
    view = {
      pipeline,
      stages: meta.stages
        .filter((s) => s.pipeline_id === pipeline.id)
        .sort((a, b) => (a.order_nr ?? 0) - (b.order_nr ?? 0)),
      open: open.list.filter((d) => d && Number.isInteger(d.id)),
      more: open.more,
      won: closed.list.filter((d) => d?.status === 'won' && inMonth(d.won_time)),
      lost: closed.list.filter((d) => d?.status === 'lost' && inMonth(d.lost_time)),
    };
    render();
    note.textContent = `Weighted = value × stage probability · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Pipedrive (${String(err?.code ?? 'error')}).`;
  }
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  if (!view) return;
  const { pipeline, stages, open, won, lost } = view;
  const stageOf = new Map(stages.map((s) => [s.id, s]));
  const counts = new Map();
  for (const d of [...open, ...won]) counts.set(d.currency, (counts.get(d.currency) ?? 0) + 1);
  const currency = String([...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'USD');
  const value = (d) => (d.currency === currency ? Number(d.value) || 0 : 0);
  const chance = (d) =>
    (Number.isFinite(d.probability)
      ? d.probability
      : Number(stageOf.get(d.stage_id)?.deal_probability ?? 100)) / 100;
  const rotting = (d) => {
    const s = stageOf.get(d.stage_id);
    const since = Date.parse(d.stage_change_time ?? d.add_time);
    return Boolean(
      s?.is_deal_rot_enabled &&
      Number.isFinite(s.days_to_rotten) &&
      Number.isFinite(since) &&
      Date.now() - since > s.days_to_rotten * DAY,
    );
  };
  const sum = (list, f = value) => list.reduce((a, d) => a + f(d), 0);

  $('pipeline').textContent = String(pipeline.name || 'Pipeline');
  $('count').textContent = `${String(open.length)}${view.more ? '+' : ''} open`;
  $('t-open').textContent = money(sum(open), currency);
  $('t-weighted').textContent = money(
    sum(open, (d) => value(d) * chance(d)),
    currency,
  );
  $('t-won').textContent = `${money(sum(won), currency)} · ${String(won.length)}`;
  $('t-lost').textContent = String(lost.length);
  $('t-rate').textContent =
    won.length + lost.length > 0
      ? `${String(Math.round((won.length / (won.length + lost.length)) * 100))}%`
      : '–';

  const list = $('list');
  list.className = tab === 'stages' ? 'list bars' : 'list';
  let rows;
  if (tab === 'stages') {
    const per = stages.map((s) => {
      const here = open.filter((d) => d.stage_id === s.id);
      return {
        s,
        n: here.length,
        v: sum(here),
        w: sum(here, (d) => value(d) * chance(d)),
        rot: here.filter(rotting).length,
      };
    });
    const top = Math.max(1, ...per.map((p) => p.v));
    rows = per.map(({ s, n, v, w, rot }) => {
      const li = document.createElement('li');
      const track = span('track', '');
      const fill = span('fill', '');
      fill.style.width = `${String(Math.max(1, Math.round((v / top) * 100)))}%`;
      const weighted = span('fill weighted', '');
      weighted.style.width = `${String(Math.round((w / top) * 100))}%`;
      track.append(fill, weighted);
      li.append(
        span('main', String(s.name || 'Stage')),
        span('amount', money(v, currency)),
        span(
          'meta',
          `${String(n)} ${n === 1 ? 'deal' : 'deals'} · weighted ${money(w, currency)} · ${String(s.deal_probability ?? 100)}%${rot ? ` · ${String(rot)} rotting` : ''}`,
        ),
        track,
      );
      return li;
    });
  } else if (tab === 'deals') {
    rows = [...open]
      .sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0))
      .slice(0, 100)
      .map((d) => dealRow(d, stages, stageOf, rotting(d)));
  } else {
    rows = [...won, ...lost]
      .sort((a, b) => Date.parse(b.won_time ?? b.lost_time) - Date.parse(a.won_time ?? a.lost_time))
      .map((d) => {
        const li = document.createElement('li');
        const isWon = d.status === 'won';
        const main = span('main', String(d.title || 'Untitled deal'));
        main.append(span(`tag${isWon ? ' good' : ''}`, isWon ? 'Won' : 'Lost'));
        li.append(
          main,
          span('amount', money(Number(d.value) || 0, String(d.currency || currency))),
          span(
            'meta',
            `${day(isWon ? d.won_time : d.lost_time)}${!isWon && d.lost_reason ? ` · ${String(d.lost_reason)}` : ''}`,
          ),
        );
        return li;
      });
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent =
      tab === 'closed' ? 'Nothing won or lost this month yet.' : 'No open deals in this pipeline.';
    rows = [li];
  }
  list.replaceChildren(...rows);
}

function dealRow(d, stages, stageOf, rot) {
  const li = document.createElement('li');
  const main = span('main', String(d.title || 'Untitled deal'));
  if (rot) main.append(span('tag', 'Rotting'));
  const close = d.expected_close_date ? ` · closes ${day(d.expected_close_date)}` : '';
  li.append(
    main,
    span('amount', money(Number(d.value) || 0, String(d.currency || 'USD'))),
    span('meta', `${String(stageOf.get(d.stage_id)?.name ?? 'Unknown stage')}${close}`),
  );
  const move = document.createElement('div');
  move.className = 'move';
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Stage for ${String(d.title || 'deal')}`);
  for (const s of stages) {
    const option = document.createElement('option');
    option.value = String(s.id);
    option.textContent = String(s.name || 'Stage');
    option.selected = s.id === d.stage_id;
    select.append(option);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Move';
  button.disabled = true;
  select.addEventListener('change', () => {
    button.disabled = Number(select.value) === d.stage_id;
  });
  button.addEventListener('click', () => void moveDeal(d, Number(select.value), button));
  move.append(select, button);
  li.append(move);
  return li;
}

async function moveDeal(deal, stageId, button) {
  if (!Number.isInteger(deal.id) || !view?.stages.some((s) => s.id === stageId)) return;
  button.disabled = true;
  button.textContent = 'Moving…';
  try {
    await call(`/deals/${String(deal.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ stage_id: stageId }),
    });
    note.textContent = `Moved ${String(deal.title || 'the deal')}.`;
    await load();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Pipedrive (${String(err?.code ?? 'error')}).`;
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
dash.onProps(() => void load());
