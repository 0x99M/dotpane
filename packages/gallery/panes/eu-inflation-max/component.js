// Every 6 hours asks Eurostat for annual HICP inflation three ways: one area's headline and core
// rates over the chosen years, the newest rate of every EU and EFTA country, and the area's rate per
// spending category. Picking a country in the ranking makes it the area of the other two views.
const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr';
const SVG = 'http://www.w3.org/2000/svg';
/** Eurostat geo codes. Only the EU, EFTA and their aggregates: their data may be reused commercially. */
const AREAS = {
  'Euro area': 'EA',
  'European Union': 'EU27_2020',
  Austria: 'AT',
  Belgium: 'BE',
  Bulgaria: 'BG',
  Croatia: 'HR',
  Cyprus: 'CY',
  Czechia: 'CZ',
  Denmark: 'DK',
  Estonia: 'EE',
  Finland: 'FI',
  France: 'FR',
  Germany: 'DE',
  Greece: 'EL',
  Hungary: 'HU',
  Iceland: 'IS',
  Ireland: 'IE',
  Italy: 'IT',
  Latvia: 'LV',
  Lithuania: 'LT',
  Luxembourg: 'LU',
  Malta: 'MT',
  Netherlands: 'NL',
  Norway: 'NO',
  Poland: 'PL',
  Portugal: 'PT',
  Romania: 'RO',
  Slovakia: 'SK',
  Slovenia: 'SI',
  Spain: 'ES',
  Sweden: 'SE',
  Switzerland: 'CH',
};
const CATEGORIES = [
  ['CP01', 'Food and drinks'],
  ['CP02', 'Alcohol and tobacco'],
  ['CP03', 'Clothing and shoes'],
  ['CP04', 'Housing and energy'],
  ['CP05', 'Furnishings'],
  ['CP06', 'Health'],
  ['CP07', 'Transport'],
  ['CP08', 'Information and communication'],
  ['CP09', 'Recreation and culture'],
  ['CP10', 'Education'],
  ['CP11', 'Restaurants and hotels'],
  ['CP12', 'Insurance and finance'],
  ['CP13', 'Personal care and other'],
];
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let focus = 'Euro area';
let years = 5;
let view = 'trend';
/** @type {{ month: string, value: number, core: number }[]} */
let trend = [];

/** Reads cells of a JSON-stat 2.0 answer; dimensions left out of `pick` take their first category. */
function reader(/** @type {any} */ d) {
  const ids = /** @type {string[]} */ (Array.isArray(d?.id) ? d.id : []);
  const size = /** @type {number[]} */ (Array.isArray(d?.size) ? d.size : []);
  const stride = ids.map((_, i) => size.slice(i + 1).reduce((a, b) => a * b, 1));
  return (/** @type {Record<string, string>} */ pick) => {
    let at = 0;
    for (const [k, id] of ids.entries()) {
      const index = d.dimension?.[id]?.category?.index ?? {};
      const pos = id in pick ? index[pick[id]] : 0;
      if (typeof pos !== 'number') return { value: NaN, flag: '' };
      at += pos * stride[k];
    }
    const value = d.value?.[at];
    return { value: typeof value === 'number' ? value : NaN, flag: String(d.status?.[at] ?? '') };
  };
}

const times = (/** @type {any} */ d) =>
  Object.entries(d?.dimension?.time?.category?.index ?? {})
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map(([t]) => t);

/** The newest month with a value, and the value of the month before it. */
function latest(cell, months, pick) {
  for (let i = months.length - 1; i >= 0; i -= 1) {
    const now = cell({ ...pick, time: months[i] });
    if (Number.isFinite(now.value)) {
      const before = i > 0 ? cell({ ...pick, time: months[i - 1] }).value : NaN;
      return { ...now, month: months[i], previous: before };
    }
  }
  return null;
}

const pct = (v) =>
  Number.isFinite(v)
    ? `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`
    : '–';

const monthName = (t, long = true) =>
  new Date(`${t}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: long ? 'long' : 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs, text) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function dashText(code) {
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Eurostat took too long — trying again soon';
  return `Eurostat call failed (${code})`;
}

async function stat(query) {
  const res = await dash.fetch(`${API}?format=JSON&lang=EN&unit=RCH_A${query}`, { cache: 3600 });
  if (!res.ok)
    throw Object.assign(new Error(`Eurostat answered ${res.status} — trying again later`), {
      shown: true,
    });
  return /** @type {any} */ (await res.json());
}

/** A bar row: name, a bar scaled to `scale`, the value and an optional second line. */
function barRow(tag, name, value, scale, extra = '') {
  const row = el(tag, 'row');
  if (tag === 'button') /** @type {HTMLButtonElement} */ (row).type = 'button';
  const track = el('span', 'track');
  const fill = el('span', `fill${value < 0 ? ' neg' : ''}`);
  fill.style.display = 'block';
  fill.style.width = `${Number.isFinite(value) && scale > 0 ? Math.min(100, (Math.abs(value) / scale) * 100) : 0}%`;
  track.append(fill);
  const val = el('span', 'val', pct(value));
  if (extra) val.append(el('small', '', extra));
  row.append(el('span', 'name', name), track, val);
  return row;
}

function drawChart() {
  const box = $('plot').getBoundingClientRect();
  const W = Math.max(240, Math.round(box.width) || 600);
  const H = Math.max(80, Math.round(box.height) || 180);
  const chart = $('chart');
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const points = trend.filter((p) => Number.isFinite(p.value));
  if (points.length < 2) {
    chart.replaceChildren(svg('text', { x: 8, y: 20, class: 'axis' }, 'Not enough months yet'));
    return;
  }
  const all = points.flatMap((p) => [p.value, p.core]).filter(Number.isFinite);
  const lo = Math.floor(Math.min(0, ...all));
  const hi = Math.ceil(Math.max(3, ...all));
  const step = hi - lo > 8 ? 2 : 1;
  const L = 30;
  const B = 16;
  const x = (i) => L + (i / (trend.length - 1)) * (W - L - 6);
  const y = (v) => 4 + (1 - (v - lo) / (hi - lo)) * (H - B - 8);
  const parts = [];
  for (let v = lo; v <= hi; v += step) {
    parts.push(svg('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }));
    parts.push(svg('text', { class: 'axis', x: L - 4, y: y(v) + 3, 'text-anchor': 'end' }, `${v}`));
  }
  trend.forEach((p, i) => {
    if (p.month.endsWith('-01') && i < trend.length - 2)
      parts.push(svg('text', { class: 'axis', x: x(i), y: H - 3 }, p.month.slice(0, 4)));
  });
  parts.push(svg('line', { class: 'target', x1: L, x2: W, y1: y(2), y2: y(2) }));
  const path = (key) =>
    trend
      .map((p, i) => (Number.isFinite(p[key]) ? `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}` : ''))
      .filter(Boolean)
      .map((pt, i) => `${i ? 'L' : 'M'}${pt}`)
      .join('');
  parts.push(svg('path', { class: 'line-core', d: path('core') }));
  parts.push(svg('path', { class: 'line-headline', d: path('value') }));
  let lastIndex = trend.length - 1;
  while (lastIndex > 0 && !Number.isFinite(trend[lastIndex].value)) lastIndex -= 1;
  const last = trend[lastIndex];
  parts.push(svg('circle', { class: 'dot', cx: x(lastIndex), cy: y(last.value), r: 4 }));
  chart.replaceChildren(...parts);
  const peak = points.reduce((a, b) => (b.value > a.value ? b : a));
  chart.setAttribute(
    'aria-label',
    `Annual inflation in ${focus} from ${monthName(trend[0].month)} to ${monthName(last.month)}, now ${pct(last.value)}`,
  );
  $('stats').textContent = `Peak ${pct(peak.value)} in ${monthName(peak.month, false)}`;
}

function showTrend(cell, months) {
  trend = months.map((month) => ({
    month,
    value: cell({ coicop18: 'TOTAL', time: month }).value,
    core: cell({ coicop18: 'TOT_X_NRG_FOOD', time: month }).value,
  }));
  const head = latest(cell, months, { coicop18: 'TOTAL' });
  const core = latest(cell, months, { coicop18: 'TOT_X_NRG_FOOD' });
  $('rate').textContent = pct(head ? head.value : NaN);
  $('month').textContent = head
    ? `${monthName(head.month)}${head.flag === 'e' ? ' (estimate)' : ''}`
    : 'No figures yet';
  $('core').textContent = core ? `Core ${pct(core.value)} · without energy, food and drinks` : '';
  drawChart();
}

function showCountries(/** @type {any} */ d) {
  const cell = reader(d);
  const months = times(d);
  const rows = Object.entries(AREAS)
    .map(([name, geo]) => ({ name, geo, last: latest(cell, months, { geo }) }))
    .filter((r) => r.last !== null)
    .sort((a, b) => (b.last?.value ?? 0) - (a.last?.value ?? 0));
  const scale = Math.max(1, ...rows.map((r) => Math.abs(r.last?.value ?? 0)));
  $('ranking').replaceChildren(
    ...rows.map((r) => {
      const li = el('li');
      const extra = r.last && r.last.month !== months.at(-1) ? monthName(r.last.month, false) : '';
      const row = barRow('button', r.name, r.last?.value ?? NaN, scale, extra);
      row.classList.toggle('agg', r.geo === 'EA' || r.geo === 'EU27_2020');
      row.classList.toggle('on', r.name === focus);
      row.setAttribute('aria-pressed', String(r.name === focus));
      row.addEventListener('click', () => {
        focus = r.name;
        $('area').textContent = focus;
        load(false);
      });
      li.append(row);
      return li;
    }),
  );
}

function showCategories(/** @type {any} */ d) {
  const cell = reader(d);
  const months = times(d);
  const rows = CATEGORIES.map(([code, name]) => ({
    name,
    last: latest(cell, months, { coicop18: code }),
  }));
  const scale = Math.max(1, ...rows.map((r) => Math.abs(r.last?.value ?? 0)));
  const month = rows.find((r) => r.last)?.last?.month;
  $('catnote').textContent = month
    ? `Annual rate by spending category in ${focus}, ${monthName(month)}. Small text: change from the month before.`
    : `No category figures for ${focus} yet.`;
  $('cats').replaceChildren(
    ...rows.map((r) => {
      const li = el('li');
      const move = r.last ? Math.round((r.last.value - r.last.previous) * 10) / 10 : NaN;
      const extra = Number.isFinite(move)
        ? `${move > 0 ? '▲ ' : move < 0 ? '▼ ' : ''}${Math.abs(move).toFixed(1)} pt`
        : '';
      li.append(barRow('div', r.name, r.last?.value ?? NaN, scale, extra));
      return li;
    }),
  );
}

async function load(all = true) {
  const asked = `${focus}|${years}`;
  const geo = AREAS[focus] ?? 'EA';
  const since = `${new Date().getUTCFullYear() - years}-01`;
  try {
    const [t, c, k] = await Promise.all([
      stat(`&geo=${geo}&coicop18=TOTAL&coicop18=TOT_X_NRG_FOOD&sinceTimePeriod=${since}`),
      all
        ? stat(
            `&coicop18=TOTAL&lastTimePeriod=3${Object.values(AREAS)
              .map((g) => `&geo=${g}`)
              .join('')}`,
          )
        : Promise.resolve(null),
      stat(
        `&geo=${geo}&lastTimePeriod=3${CATEGORIES.map(([code]) => `&coicop18=${code}`).join('')}`,
      ),
    ]);
    if (asked !== `${focus}|${years}`) return;
    showTrend(reader(t), times(t));
    if (c) showCountries(c);
    else
      for (const row of $('ranking').querySelectorAll('.row')) {
        const on = row.querySelector('.name')?.textContent === focus;
        row.classList.toggle('on', on);
        row.setAttribute('aria-pressed', String(on));
      }
    showCategories(k);
    const today = new Date().toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    say(`Source: Eurostat (prc_hicp_minr), retrieved ${today}`);
  } catch (err) {
    if (asked !== `${focus}|${years}`) return;
    say(err.code ? dashText(err.code) : err.shown ? err.message : 'Could not read Eurostat', true);
  }
}

function show(next) {
  view = next;
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const on = /** @type {HTMLElement} */ (tab).dataset.view === view;
    tab.setAttribute('aria-selected', String(on));
    $(/** @type {HTMLElement} */ (tab).dataset.view).hidden = !on;
  }
  if (view === 'trend') drawChart();
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => show(/** @type {HTMLElement} */ (tab).dataset.view));

function setProps(props) {
  focus = String(props.area ?? 'Euro area');
  if (!(focus in AREAS)) focus = 'Euro area';
  years = Number.parseInt(String(props.years ?? '5'), 10) || 5;
  $('area').textContent = focus;
}

setProps(dash.props);
dash.onResize(() => {
  if (view === 'trend') drawChart();
});
dash.refresh(21600, () => load());
dash.onProps((props) => {
  setProps(props);
  load();
});
