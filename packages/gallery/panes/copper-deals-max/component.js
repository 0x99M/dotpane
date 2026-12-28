// Your Copper pipeline in depth every 10 minutes: open and weighted value per stage, what closes
// soon or is overdue, quiet opportunities, and a list where you move an opportunity to a new stage.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.copper.com/developer_api/v1/';
const MAX_PAGES = 3;
const PAGE = 200;
const TABS = ['stages', 'soon', 'all'];
const DAY = 86_400_000;
let pipelines = null;
let pipelinesAt = 0;
let tab = 'stages';
let view = null;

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
      notation: Math.abs(amount) >= 1e6 ? 'compact' : 'standard',
      maximumFractionDigits: Math.abs(amount) >= 1e6 ? 1 : 0,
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
  if (['main', 'amount'].includes(cls)) el.dataset.dashPrivate = '';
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
      return;
    }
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
      opps.push(...list.filter((o) => Number.isInteger(o?.id)));
      more = list.length === PAGE;
      if (!more) break;
    }
    const stages = Array.isArray(pipeline.stages) ? pipeline.stages : [];
    view = { pipeline, stages, opps, more };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Copper (${String(err?.code ?? 'error')}).`;
  }
}

const value = (o) => Number(o.monetary_value) || 0;
const weighted = (o) =>
  (value(o) * Math.min(100, Math.max(0, Number(o.win_probability) || 0))) / 100;
const lastTouch = (o) => (Number(o.date_last_contacted) || Number(o.date_created) || 0) * 1000;

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!view) return;
  const { pipeline, stages, opps, more } = view;
  const plus = more ? '+' : '';
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const closing = opps.filter((o) => {
    const c = closeDate(o.close_date);
    return c && c >= monthStart && c < monthEnd;
  });
  const quiet = opps.filter((o) => Date.now() - lastTouch(o) > 14 * DAY);
  $('title').textContent = String(pipeline.name || 'Copper pipeline');
  $('count').textContent = `${String(opps.length)}${plus} open`;
  $('open').textContent = `${money(opps.reduce((s, o) => s + value(o), 0))}${plus}`;
  $('weighted').textContent = `${money(opps.reduce((s, o) => s + weighted(o), 0))}${plus}`;
  $('month').textContent =
    `${String(closing.length)} · ${money(closing.reduce((s, o) => s + value(o), 0))}`;
  $('quiet').textContent = String(quiet.length);

  let rows;
  if (tab === 'stages') {
    const sums = stages.map((s) => {
      const mine = opps.filter((o) => o.pipeline_stage_id === s.id);
      return {
        s,
        n: mine.length,
        full: mine.reduce((sum, o) => sum + value(o), 0),
        w: mine.reduce((sum, o) => sum + weighted(o), 0),
      };
    });
    const top = Math.max(1, ...sums.map((x) => x.full));
    rows = sums.map(({ s, n, full, w }) => {
      const li = document.createElement('li');
      const track = span('track', '');
      track.setAttribute('aria-hidden', 'true');
      const a = span('full', '');
      a.style.width = `${String((full / top) * 100)}%`;
      const b = span('weighted', '');
      b.style.width = `${String((w / top) * 100)}%`;
      track.append(a, b);
      li.append(
        span('main', `${String(s.name || 'Stage')} · ${String(n)}`),
        span('amount', `${money(full)} → ${money(w)}`),
        track,
        span('meta', `${String(Number(s.win_probability) || 0)}% win probability`),
      );
      return li;
    });
  } else if (tab === 'soon') {
    const horizon = new Date(today.getTime() + 30 * DAY);
    rows = opps
      .map((o) => ({ o, c: closeDate(o.close_date) }))
      .filter(({ c }) => c && c < horizon)
      .sort((a, b) => a.c.getTime() - b.c.getTime())
      .slice(0, 100)
      .map(({ o, c }) => oppRow(o, stages, c < today));
  } else {
    rows = opps.slice(0, 100).map((o) => oppRow(o, stages, false));
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent =
      tab === 'soon' ? 'Nothing closes in the next 30 days.' : 'No open opportunities.';
    rows = [li];
  }
  $('list').replaceChildren(...rows);
  note.textContent = `Weighted = value × win probability · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function oppRow(o, stages, overdue) {
  const li = document.createElement('li');
  const c = closeDate(o.close_date);
  const stage = stages.find((s) => s.id === o.pipeline_stage_id);
  const meta = span(
    'meta',
    [
      o.company_name ? String(o.company_name) : '',
      stage ? String(stage.name) : '',
      c ? `closes ${c.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'No details',
  );
  if (overdue) meta.append(span('tag', 'overdue'));
  li.append(span('main', String(o.name || 'Untitled')), span('amount', money(value(o))), meta);
  if (tab !== 'all') return li;
  const act = document.createElement('div');
  act.className = 'act';
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Stage for ${String(o.name || 'opportunity')}`);
  for (const s of stages) {
    const option = document.createElement('option');
    option.value = String(s.id);
    option.textContent = String(s.name || 'Stage');
    option.selected = s.id === o.pipeline_stage_id;
    select.append(option);
  }
  const move = document.createElement('button');
  move.type = 'button';
  move.className = 'small go';
  move.textContent = 'Move';
  move.disabled = true;
  select.addEventListener('change', () => {
    move.disabled = Number(select.value) === o.pipeline_stage_id;
  });
  move.addEventListener('click', () => void moveOpp(o, Number(select.value), move));
  act.append(select, move);
  li.append(act);
  return li;
}

async function moveOpp(o, stageId, button) {
  if (!Number.isInteger(o.id) || !view?.stages.some((s) => s.id === stageId)) return;
  button.disabled = true;
  button.textContent = 'Moving…';
  try {
    await call(`opportunities/${String(o.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ pipeline_stage_id: stageId }),
    });
    await load();
    note.textContent = `Moved ${String(o.name || 'the opportunity')}.`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Copper (${String(err?.code ?? 'error')}).`;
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
