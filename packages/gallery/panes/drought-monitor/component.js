// This week's US Drought Monitor split (none, D0–D4) for one state and the change in drought
// since last week, from the NDMC's public USDM data services. No key; every 6 hours.
const API =
  'https://usdmdataservices.unl.edu/api/StateStatistics/GetDroughtSeverityStatisticsByAreaPercent';
const STATES =
  'AL01 AK02 AZ04 AR05 CA06 CO08 CT09 DE10 DC11 FL12 GA13 HI15 ID16 IL17 IN18 IA19 KS20 KY21 LA22 ME23 MD24 MA25 MI26 MN27 MS28 MO29 MT30 NE31 NV32 NH33 NJ34 NM35 NY36 NC37 ND38 OH39 OK40 OR41 PA42 RI44 SC45 SD46 TN47 TX48 UT49 VT50 VA51 WA53 WV54 WI55 WY56 PR72';
const NAMES =
  'Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,District of Columbia,Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming,Puerto Rico'.split(
    ',',
  );
const LIST = STATES.split(' ').map((s, i) => ({
  code: s.slice(0, 2),
  fips: s.slice(2),
  name: NAMES[i],
}));
const CATS = [
  ['none', 'None'],
  ['d0', 'D0 Abnormally dry'],
  ['d1', 'D1 Moderate'],
  ['d2', 'D2 Severe'],
  ['d3', 'D3 Extreme'],
  ['d4', 'D4 Exceptional'],
];
const $ = (id) => document.getElementById(id);

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function findState(text) {
  const t = String(text ?? '')
    .trim()
    .toLowerCase();
  return LIST.find((s) => s.code.toLowerCase() === t || s.name.toLowerCase() === t);
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const pct = (v) => `${v < 10 && v > 0 ? v.toFixed(1) : Math.round(v)}%`;

async function load() {
  const state = findState(dash.props.state);
  if (!state) {
    $('state').textContent = 'US drought';
    say('Type a US state in settings, such as Texas or TX.');
    return;
  }
  $('state').textContent = state.name;
  const end = Date.now();
  const url = `${API}?aoi=${state.fips}&startdate=${day(end - 35 * 86400000)}&enddate=${day(end)}&statisticsType=2`;
  try {
    const res = await dash.fetch(url, { headers: { accept: 'application/json' }, cache: 3600 });
    if (!res.ok) throw new Error(`The Drought Monitor answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    const weeks = (Array.isArray(json) ? json : [])
      .map((w) => ({
        date: String(w?.mapDate ?? '').slice(0, 10),
        values: Object.fromEntries(CATS.map(([k]) => [k, Number(w?.[k])])),
      }))
      .filter((w) => w.date && CATS.every(([k]) => Number.isFinite(w.values[k])))
      .sort((a, b) => b.date.localeCompare(a.date));
    if (weeks.length === 0)
      throw new Error('The Drought Monitor has no recent maps for this state.');
    render(weeks);
    say('');
  } catch (err) {
    dash.log('drought failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach the Drought Monitor (${err.code}).`
        : String(err?.message ?? 'The Drought Monitor sent something unexpected.'),
    );
  }
}

function inDrought(w) {
  return w.values.d1 + w.values.d2 + w.values.d3 + w.values.d4;
}

function render(weeks) {
  const [now, before] = weeks;
  const share = inDrought(now);
  $('share').textContent = pct(share);
  $('week').textContent = `Map of ${new Date(`${now.date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })}`;
  const change = $('change');
  if (before) {
    const d = share - inDrought(before);
    change.textContent =
      Math.abs(d) < 0.05
        ? 'Same as last week'
        : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts`;
    change.className = d < -0.05 ? 'change better' : 'change';
  } else change.textContent = '';
  $('bar').replaceChildren(
    ...CATS.map(([k]) => {
      const s = document.createElement('span');
      s.className = `c-${k}`;
      s.style.width = `${Math.max(0, now.values[k])}%`;
      return s;
    }),
  );
  $('bar').setAttribute(
    'aria-label',
    CATS.map(([k, name]) => `${name} ${pct(now.values[k])}`).join(', '),
  );
  $('legend').replaceChildren(
    ...CATS.map(([k, name]) => {
      const li = document.createElement('li');
      const i = document.createElement('i');
      i.className = `c-${k}`;
      li.append(i, `${name.split(' ')[0]} ${pct(now.values[k])}`);
      li.title = name;
      return li;
    }),
  );
}

dash.refresh(21600, load);
dash.onProps(load);
