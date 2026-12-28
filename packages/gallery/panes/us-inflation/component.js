// Twice a day asks the BLS Public Data API (with your key) for CPI-U series and shows the 12-month
// inflation rate, the latest seasonally adjusted monthly change, and core, food, energy and shelter.
const API = 'https://api.bls.gov/publicAPI/v2/timeseries/data/';
const HEADLINE = 'CUUR0000SA0';
const ADJUSTED = 'CUSR0000SA0';
const PARTS = [
  ['CUUR0000SA0L1E', 'Core'],
  ['CUUR0000SAF1', 'Food'],
  ['CUUR0000SA0E', 'Energy'],
  ['CUUR0000SAH1', 'Shelter'],
];
const $ = (id) => /** @type {any} */ (document.getElementById(id));

/** Months BLS did not publish ("-") that were filled in from the months either side. */
const filled = new Set();

/** Index values by month key "2026-10". A lone unpublished month gets the geometric mean of its neighbours. */
function byMonth(/** @type {any[]} */ data) {
  /** @type {Map<string, number>} */
  const map = new Map();
  for (const row of data) {
    const m = /^M(0[1-9]|1[0-2])$/u.exec(String(row?.period ?? ''));
    const v = Number.parseFloat(String(row?.value ?? ''));
    if (m && Number.isFinite(v)) map.set(`${row.year}-${m[1]}`, v);
  }
  for (const row of data) {
    const m = /^M(0[1-9]|1[0-2])$/u.exec(String(row?.period ?? ''));
    const key = m ? `${row.year}-${m[1]}` : '';
    const before = map.get(shift(key, -1));
    const after = map.get(shift(key, 1));
    if (m && !map.has(key) && before !== undefined && after !== undefined) {
      map.set(key, Math.sqrt(before * after));
      filled.add(key);
    }
  }
  return map;
}

function shift(key, months) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Percent change over `months` months ending at `key`. */
function change(map, key, months) {
  const now = map.get(key);
  const then = map.get(shift(key, -months));
  return now !== undefined && then !== undefined && then > 0 ? (now / then - 1) * 100 : NaN;
}

const pct = (v, sign = false) =>
  Number.isFinite(v)
    ? `${v < 0 ? '−' : sign && v > 0 ? '+' : ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`
    : '–';

const monthName = (key) =>
  new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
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
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your BLS API key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'BLS took too long — trying again soon';
  return `BLS call failed (${code})`;
}

async function load() {
  const year = new Date().getUTCFullYear();
  const body = JSON.stringify({
    seriesid: [HEADLINE, ADJUSTED, ...PARTS.map(([id]) => id)],
    startyear: String(year - 2),
    endyear: String(year),
    registrationkey: '{{secrets.BLS_KEY}}',
  });
  try {
    const res = await dash.fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    if (!res.ok) return say(`BLS answered ${res.status} — trying again later`, true);
    /** @type {any} */
    const answer = await res.json();
    if (answer?.status !== 'REQUEST_SUCCEEDED') {
      const why = Array.isArray(answer?.message) ? String(answer.message[0] ?? '') : '';
      return say(`BLS: ${why.slice(0, 120) || 'request not processed'}`, true);
    }
    filled.clear();
    /** @type {Map<string, Map<string, number>>} */
    const series = new Map();
    for (const s of answer.Results?.series ?? [])
      series.set(String(s.seriesID), byMonth(Array.isArray(s.data) ? s.data : []));
    const headline = series.get(HEADLINE) ?? new Map();
    const latest = [...headline.keys()].sort().at(-1);
    if (latest === undefined) {
      $('rate').textContent = '–';
      $('month').textContent = 'No figures yet';
      return say('Source: BLS.gov');
    }
    $('rate').textContent = pct(change(headline, latest, 12));
    $('month').textContent = `Over 12 months, to ${monthName(latest)}`;
    const monthly = change(series.get(ADJUSTED) ?? new Map(), latest, 1);
    $('monthly').textContent = Number.isFinite(monthly)
      ? `${pct(monthly, true)} in the month, seasonally adjusted`
      : '';
    $('parts').replaceChildren(
      ...PARTS.map(([id, label]) => {
        const li = el('li');
        li.title = `${label}, 12 months to ${monthName(latest)}`;
        li.append(
          el('span', '', label),
          el('b', '', pct(change(series.get(id) ?? new Map(), latest, 12))),
        );
        return li;
      }),
    );
    const today = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const gap = shift(latest, -12);
    const gapNote = filled.has(gap) ? ` · ${monthName(gap)} not published, filled in` : '';
    say(`Source: BLS.gov, retrieved ${today}${gapNote} · BLS cannot vouch for derived figures`);
  } catch (err) {
    say(err.code ? dashText(err.code) : 'Could not read BLS', true);
  }
}

dash.refresh(43200, load);
