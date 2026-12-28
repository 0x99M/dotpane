// Asks Eurostat every 6 hours for the latest annual HICP inflation of one area (the euro area by
// default): the headline rate and its move since the month before, plus core, energy, food and services.
const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr';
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
const PARTS = [
  ['TOT_X_NRG_FOOD', 'Core'],
  ['NRG', 'Energy'],
  ['FOOD', 'Food'],
  ['SERV', 'Services'],
];
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let area = 'Euro area';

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

const pct = (v) =>
  Number.isFinite(v)
    ? `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`
    : '–';

const monthName = (t, style = 'long') =>
  new Date(`${t}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: style === 'long' ? 'long' : 'short',
    ...(style === 'month' ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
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

/** The newest month with a value for one item, and the value of the month before it. */
function latest(cell, months, coicop) {
  for (let i = months.length - 1; i >= 0; i -= 1) {
    const now = cell({ coicop18: coicop, time: months[i] });
    if (Number.isFinite(now.value)) {
      const before = i > 0 ? cell({ coicop18: coicop, time: months[i - 1] }).value : NaN;
      return { ...now, month: months[i], previous: before, previousMonth: months[i - 1] ?? '' };
    }
  }
  return null;
}

function showChange(head) {
  const change = $('change');
  change.className = 'change';
  const move = Math.round((head.value - head.previous) * 10) / 10;
  if (!Number.isFinite(move)) change.textContent = '';
  else if (move === 0) change.textContent = `Same as in ${monthName(head.previousMonth, 'month')}`;
  else {
    change.classList.add(move > 0 ? 'up' : 'down');
    change.textContent = `${move > 0 ? '▲ Up' : '▼ Down'} ${Math.abs(move).toFixed(1)} points from ${monthName(head.previousMonth, 'month')}`;
  }
}

async function load() {
  const asked = area;
  const geo = AREAS[asked] ?? 'EA';
  const codes = ['TOTAL', ...PARTS.map(([c]) => c)].map((c) => `&coicop18=${c}`).join('');
  const url = `${API}?format=JSON&lang=EN&unit=RCH_A&geo=${geo}${codes}&lastTimePeriod=3`;
  try {
    const res = await dash.fetch(url, { cache: 3600 });
    if (asked !== area) return;
    if (!res.ok) return say(`Eurostat answered ${res.status} — trying again later`, true);
    /** @type {any} */
    const d = await res.json();
    const cell = reader(d);
    const months = times(d);
    const head = latest(cell, months, 'TOTAL');
    if (!head) {
      $('rate').textContent = '–';
      $('month').textContent = 'No figures for this area yet';
      $('change').textContent = '';
      $('parts').replaceChildren();
      return say('Source: Eurostat');
    }
    $('rate').textContent = pct(head.value);
    $('month').textContent =
      `Annual inflation, ${monthName(head.month)}${head.flag === 'e' ? ' (estimate)' : ''}`;
    showChange(head);
    $('parts').replaceChildren(
      ...PARTS.map(([code, label]) => {
        const part = latest(cell, months, code);
        const li = el('li');
        li.title = part ? `${label}, ${monthName(part.month)}` : label;
        li.append(el('span', '', label), el('b', '', pct(part ? part.value : NaN)));
        return li;
      }),
    );
    const today = new Date().toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    say(`Source: Eurostat (prc_hicp_minr), retrieved ${today}`);
  } catch (err) {
    if (asked !== area) return;
    say(err.code ? dashText(err.code) : 'Could not read Eurostat', true);
  }
}

function setProps(props) {
  area = String(props.area ?? 'Euro area');
  if (!(area in AREAS)) area = 'Euro area';
  $('area').textContent = area;
}

setProps(dash.props);
dash.refresh(21600, load);
dash.onProps((props) => {
  setProps(props);
  load();
});
