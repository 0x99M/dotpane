// Every 10 minutes lists your Honeycomb SLOs and triggers; every 30 minutes reads SLO history for an
// error-budget burn chart, the last day's burn and when the budget runs out at that pace.
const HOSTS = { US: 'api.honeycomb.io', EU: 'api.eu1.honeycomb.io' };
const HEADERS = { 'X-Honeycomb-Team': '{{secrets.HONEYCOMB_API_KEY}}', accept: 'application/json' };
const SVG = 'http://www.w3.org/2000/svg';

const msg = document.getElementById('msg');
const picker = document.getElementById('picker');
const detail = document.getElementById('detail');
const triggerList = document.getElementById('triggers');
let slos = [];
let triggers = [];
let triggerError = '';
let hist = {};
let histAt = 0;
let histKey = '';
let chosen = '';
let tab = 'slos';

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const host = () => HOSTS[String(dash.props.region)] ?? HOSTS.US;
const dataset = () => encodeURIComponent(String(dash.props.dataset ?? '').trim() || '__all__');
const rangeDays = () => Number.parseInt(String(dash.props.days ?? '30'), 10) || 30;
const pct = (v, digits = 1) => (Number.isFinite(v) ? `${v.toFixed(digits)}%` : '–');
const tone = (budget) =>
  !Number.isFinite(budget) ? 'off' : budget <= 0 ? 'bad' : budget < 25 ? 'warn' : 'ok';
const day = (s) => new Date(s * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });

function points(id) {
  return (Array.isArray(hist[id]) ? hist[id] : [])
    .map((p) => ({
      t: Number(p?.timestamp),
      c: Number(p?.compliance),
      b: Number(p?.budget_remaining),
    }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.b))
    .sort((a, b) => a.t - b.t);
}

function stats(id) {
  const pts = points(id);
  const last = pts[pts.length - 1];
  if (!last) return { budget: NaN, compliance: NaN, burn: NaN, out: NaN, pts };
  const dayAgo = [...pts].reverse().find((p) => p.t <= last.t - 86400) ?? pts[0];
  const span = (last.t - dayAgo.t) / 86400;
  const burn = span > 0 ? (dayAgo.b - last.b) / span : NaN;
  const out = burn > 0 && last.b > 0 ? last.b / burn : NaN;
  return { budget: last.b, compliance: last.c, burn, out, pts };
}

async function call(path, init = {}) {
  const res = await dash.fetch(`https://${host()}${path}`, {
    ...init,
    headers: { ...HEADERS, ...(init.headers ?? {}) },
  });
  if (res.status === 401) throw new Error('Honeycomb answered 401. Check the configuration key.');
  if (res.status === 403)
    throw new Error('Honeycomb answered 403. Check the key permissions and your plan.');
  if (res.status === 404)
    throw new Error('Honeycomb answered 404. Check the dataset slug and region.');
  if (!res.ok) throw new Error(`Honeycomb answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

async function loadHistory() {
  const ids = slos.map((s) => String(s.id)).slice(0, 24);
  const key = `${host()}|${dataset()}|${rangeDays()}|${ids.join(',')}`;
  if (ids.length === 0 || (key === histKey && Date.now() - histAt < 1800000)) return;
  const end = Math.floor(Date.now() / 1000);
  try {
    hist =
      (await call('/1/reporting/slos/historical', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids, start_time: end - rangeDays() * 86400, end_time: end }),
      })) ?? {};
    histKey = key;
    histAt = Date.now();
  } catch (err) {
    dash.log('Honeycomb SLO history failed:', err.code ?? err.message);
  }
}

async function loadTriggers() {
  try {
    const data = await call(`/1/triggers/${dataset()}`, { cache: 300 });
    triggers = (Array.isArray(data) ? data : []).filter((t) => t && t.id);
    triggerError = '';
  } catch (err) {
    triggers = [];
    triggerError = err.code
      ? `Could not load triggers (${String(err.code)}).`
      : String(err.message);
  }
}

function drawChart(s, st) {
  const chart = /** @type {SVGElement} */ (svg('svg', { class: 'chart', viewBox: '0 0 300 90' }));
  chart.setAttribute('preserveAspectRatio', 'none');
  chart.setAttribute('role', 'img');
  const pts = st.pts;
  chart.setAttribute(
    'aria-label',
    pts.length
      ? `Error budget of ${String(s.name)} from ${pct(pts[0].b, 0)} to ${pct(st.budget, 0)}`
      : `No budget history for ${String(s.name)}`,
  );
  if (pts.length < 2) return chart;
  const values = pts.map((p) => p.b);
  const hi = Math.max(100, ...values);
  const lo = Math.min(0, ...values);
  const t0 = pts[0].t;
  const tw = pts[pts.length - 1].t - t0 || 1;
  const y = (v) => 86 - ((v - lo) / (hi - lo || 1)) * 82;
  const line = pts
    .map((p, i) => `${i ? 'L' : 'M'}${(((p.t - t0) / tw) * 300).toFixed(1)} ${y(p.b).toFixed(1)}`)
    .join('');
  chart.append(
    svg('path', { class: 'area', d: `${line}L300 ${y(lo)}L0 ${y(lo)}Z` }),
    svg('line', { class: 'zero', x1: 0, x2: 300, y1: y(0), y2: y(0) }),
    svg('path', { class: 'line', d: line }),
  );
  return chart;
}

function renderDetail() {
  const s = slos.find((x) => String(x.id) === chosen);
  if (!s) return detail.replaceChildren(el('p', '', 'Pick an SLO.'));
  const st = stats(String(s.id));
  const target = Number(s.target_per_million) / 10000;
  const dl = el('dl', 'stats');
  const stat = (label, value) => {
    const box = el('div');
    box.append(el('dt', '', label), el('dd', '', value));
    dl.append(box);
  };
  stat('Budget left', pct(st.budget, 1));
  stat('Compliance', pct(st.compliance, 3));
  stat('Target', pct(target, 2));
  stat('Burn / day', Number.isFinite(st.burn) ? `${st.burn.toFixed(1)} pts` : '–');
  const pts = st.pts;
  let outlook = 'No history in this range yet.';
  if (pts.length) {
    if (st.budget <= 0) outlook = 'The error budget is spent for this period.';
    else if (Number.isFinite(st.out))
      outlook = `At the last day's pace the budget runs out in ${st.out < 1 ? 'under a day' : `${Math.round(st.out)} days`}.`;
    else outlook = 'The budget did not shrink over the last day.';
  }
  const range = pts.length > 1 ? `${day(pts[0].t)} – ${day(pts[pts.length - 1].t)}` : '';
  detail.replaceChildren(
    priv(el('h2', '', String(s.name ?? s.id))),
    el(
      'p',
      '',
      [
        `${Number(s.time_period_days) || '?'}-day SLO`,
        s.sli?.alias ? `SLI ${String(s.sli.alias)}` : '',
        (Array.isArray(s.dataset_slugs) ? s.dataset_slugs : []).map(String).join(', '),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    dl,
    drawChart(s, st),
    el('p', '', [range, outlook].filter(Boolean).join(' · ')),
    ...(s.description ? [el('p', '', String(s.description))] : []),
  );
}

function renderPicker() {
  const rows = slos.map((s) => ({ s, st: stats(String(s.id)) }));
  rows.sort(
    (a, b) =>
      (Number.isFinite(a.st.budget) ? a.st.budget : 1e9) -
        (Number.isFinite(b.st.budget) ? b.st.budget : 1e9) ||
      String(a.s.name).localeCompare(String(b.s.name)),
  );
  if (!rows.some((r) => String(r.s.id) === chosen)) chosen = rows[0] ? String(rows[0].s.id) : '';
  if (rows.length === 0)
    return picker.replaceChildren(el('li', 'msg', 'No SLOs here. Check the dataset slug.'));
  picker.replaceChildren(
    ...rows.map(({ s, st }) => {
      const li = el('li');
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(String(s.id) === chosen));
      const side = el('span', 'side', Number.isFinite(st.budget) ? pct(st.budget, 0) : '–');
      side.dataset.tone = tone(st.budget);
      const meter = el('span', 'meter');
      meter.dataset.tone = tone(st.budget);
      const fill = el('span');
      fill.style.width = `${Number.isFinite(st.budget) ? Math.min(100, Math.max(0, st.budget)) : 0}%`;
      meter.append(fill);
      b.append(priv(el('span', 'name', String(s.name ?? s.id))), side, meter);
      b.addEventListener('click', () => {
        chosen = String(s.id);
        render();
      });
      li.append(b);
      return li;
    }),
  );
}

function renderTriggers() {
  if (triggerError) return triggerList.replaceChildren(el('li', 'msg', triggerError));
  if (triggers.length === 0)
    return triggerList.replaceChildren(el('li', 'msg', 'No triggers in this dataset.'));
  const order = (t) => (t.disabled ? 2 : t.triggered ? 0 : 1);
  triggerList.replaceChildren(
    ...[...triggers]
      .sort((a, b) => order(a) - order(b) || String(a.name).localeCompare(String(b.name)))
      .map((t) => {
        const li = el('li');
        const chip = el('span', 'chip', t.disabled ? 'disabled' : t.triggered ? 'firing' : 'ok');
        chip.dataset.tone = t.disabled ? 'off' : t.triggered ? 'bad' : 'ok';
        const calc = Array.isArray(t.query?.calculations) ? t.query.calculations[0] : null;
        const what = calc
          ? `${String(calc.op ?? '')}${calc.column ? `(${String(calc.column)})` : ''}`
          : '';
        const th = t.threshold
          ? `${what || 'value'} ${String(t.threshold.op ?? '')} ${String(t.threshold.value ?? '')}`
          : '';
        const every = Number(t.frequency)
          ? `every ${Math.round(Number(t.frequency) / 60)} min`
          : '';
        const to = (Array.isArray(t.recipients) ? t.recipients : [])
          .map((r) => String(r?.target ?? r?.type ?? ''))
          .filter(Boolean)
          .slice(0, 2)
          .join(', ');
        li.append(
          priv(el('span', 'name', String(t.name ?? t.id))),
          chip,
          el(
            'span',
            'sub',
            [th, every, t.dataset_slug ? String(t.dataset_slug) : '', to ? `to ${to}` : '']
              .filter(Boolean)
              .join(' · '),
          ),
        );
        return li;
      }),
  );
}

function render() {
  const spent = slos.filter((s) => stats(String(s.id)).budget <= 0).length;
  const firing = triggers.filter((t) => t.triggered && !t.disabled).length;
  document.getElementById('summary').textContent = [
    `${slos.length} SLOs`,
    spent ? `${spent} out of budget` : '',
    firing ? `${firing} triggers firing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('slos-tab').textContent = `SLOs · ${slos.length}`;
  document.getElementById('triggers-tab').textContent = firing
    ? `Triggers · ${firing} firing`
    : `Triggers · ${triggers.length}`;
  document.getElementById('slos').hidden = tab !== 'slos';
  triggerList.hidden = tab !== 'triggers';
  renderPicker();
  renderDetail();
  renderTriggers();
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (b).dataset.tab ?? 'slos';
    for (const o of document.querySelectorAll('[data-tab]'))
      o.setAttribute('aria-selected', String(o === b));
    render();
  });

async function load() {
  msg.hidden = true;
  try {
    const data = await call(`/1/slos/${dataset()}`, { cache: 300 });
    slos = (Array.isArray(data) ? data : []).filter((s) => s && s.id);
    await Promise.all([loadHistory(), loadTriggers()]);
    render();
  } catch (err) {
    dash.log('Honeycomb call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Honeycomb configuration key in settings.');
    show(err.code ? `Could not reach Honeycomb (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(() => {
  histKey = '';
  load();
});
