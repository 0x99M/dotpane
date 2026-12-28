// Real-time BART departures from one station (BART API, your free key), one row per destination
// with the next three trains; asks every 2 minutes and counts the minutes down locally.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const STATIONS = {
  '12th St./Oakland City Center': '12TH',
  '16th St./Mission': '16TH',
  '19th St./Oakland': '19TH',
  '24th St./Mission': '24TH',
  Antioch: 'ANTC',
  Ashby: 'ASHB',
  'Balboa Park': 'BALB',
  'Bay Fair': 'BAYF',
  'Berryessa/North San Jose': 'BERY',
  'Castro Valley': 'CAST',
  'Civic Center/UN Plaza': 'CIVC',
  Coliseum: 'COLS',
  Colma: 'COLM',
  Concord: 'CONC',
  'Daly City': 'DALY',
  'Downtown Berkeley': 'DBRK',
  'Dublin/Pleasanton': 'DUBL',
  'El Cerrito del Norte': 'DELN',
  'El Cerrito Plaza': 'PLZA',
  Embarcadero: 'EMBR',
  Fremont: 'FRMT',
  Fruitvale: 'FTVL',
  'Glen Park': 'GLEN',
  Hayward: 'HAYW',
  Lafayette: 'LAFY',
  'Lake Merritt': 'LAKE',
  MacArthur: 'MCAR',
  Millbrae: 'MLBR',
  Milpitas: 'MLPT',
  'Montgomery St.': 'MONT',
  'North Berkeley': 'NBRK',
  'North Concord/Martinez': 'NCON',
  'Oakland International Airport (OAK)': 'OAKL',
  Orinda: 'ORIN',
  'Pittsburg Center': 'PCTR',
  'Pittsburg/Bay Point': 'PITT',
  'Pleasant Hill/Contra Costa Centre': 'PHIL',
  'Powell St.': 'POWL',
  Richmond: 'RICH',
  Rockridge: 'ROCK',
  'San Bruno': 'SBRN',
  'San Francisco International Airport (SFO)': 'SFIA',
  'San Leandro': 'SANL',
  'South Hayward': 'SHAY',
  'South San Francisco': 'SSAN',
  'Union City': 'UCTY',
  'Walnut Creek': 'WCRK',
  'Warm Springs/South Fremont': 'WARM',
  'West Dublin/Pleasanton': 'WDUB',
  'West Oakland': 'WOAK',
};

class Problem extends Error {}

let groups = [];
let fetchedAt = 0;
let timer = 0;

function station() {
  return STATIONS[String(dash.props.station ?? '')] ?? 'EMBR';
}

function color(hex) {
  return /^#[0-9a-f]{6}$/i.test(String(hex ?? '')) ? String(hex) : '#1a1c1f';
}

function list(value) {
  if (Array.isArray(value)) return value;
  return value && typeof value === 'object' ? [value] : [];
}

async function load() {
  const abbr = station();
  const q = new URLSearchParams({ cmd: 'etd', orig: abbr, json: 'y' });
  const dir = String(dash.props.direction ?? 'Both');
  if (dir === 'North' || dir === 'South') q.set('dir', dir === 'North' ? 'n' : 's');
  try {
    const res = await dash.fetch(
      `https://api.bart.gov/api/etd.aspx?${q}&key={{secrets.BART_KEY}}`,
      { cache: 60 },
    );
    /** @type {any} */
    const json = await res.json().catch(() => null);
    const error = json?.root?.message?.error;
    if (error || res.status === 400 || res.status === 401 || res.status === 403)
      throw new Problem(
        /key/i.test(String(error?.text ?? 'key'))
          ? 'BART refused the key — check it in settings.'
          : `BART: ${String(error?.text ?? 'bad request')}`,
      );
    if (!res.ok) throw new Problem(`BART answered ${res.status}.`);
    const now = Date.now();
    const st = list(json?.root?.station)[0] ?? {};
    title.textContent = String(st.name ?? dash.props.station ?? 'BART');
    groups = list(st.etd).map((etd) => ({
      dest: String(etd?.destination ?? 'Train'),
      trains: list(etd?.estimate)
        .filter((e) => e?.cancelflag !== '1')
        .map((e) => {
          const min = e?.minutes === 'Leaving' ? 0 : Number(e?.minutes);
          return {
            at: now + (Number.isFinite(min) ? min : 0) * 60000,
            color: color(e?.hexcolor),
            line: String(e?.color ?? ''),
            platform: String(e?.platform ?? ''),
            cars: Number(e?.length) || 0,
            late: Math.round((Number(e?.delay) || 0) / 60),
          };
        }),
    }));
    fetchedAt = now;
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('BART call failed:', err?.code ?? err);
      note.textContent = 'Could not reach BART.';
    }
  }
  render();
}

function minutes(at) {
  return Math.floor((at - Date.now()) / 60000);
}

function render() {
  clearTimeout(timer);
  const rows = groups
    .map((g) => ({ ...g, trains: g.trains.filter((t) => t.at > Date.now() - 45000) }))
    .filter((g) => g.trains.length)
    .sort((a, b) => a.trains[0].at - b.trains[0].at);
  rowsEl.replaceChildren(
    ...rows.map((g) => {
      const first = g.trains[0];
      const li = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.style.background = first.color;
      badge.style.color = /ffff|ff99/i.test(first.color) ? '#1a1c1f' : '#fff';
      badge.textContent = first.platform ? `P${first.platform}` : '·';
      badge.title = `${first.line.toLowerCase()} line`;
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      const bits = [];
      if (first.cars) bits.push(`${first.cars} cars`);
      if (first.late > 0) {
        bits.push(`${first.late} min late`);
        small.className = 'warn';
      }
      small.textContent = bits.join(' · ');
      where.append(g.dest, small);
      const times = document.createElement('span');
      times.className = 'times';
      g.trains.slice(0, 3).forEach((t, i) => {
        const m = minutes(t.at);
        const el = document.createElement(i === 0 ? 'b' : 'span');
        el.textContent = m <= 0 ? 'Now' : `${m} min`;
        if (i === 0 && m <= 0) el.className = 'now';
        if (i > 0) times.append(' · ');
        times.append(el);
      });
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!rows.length && fetchedAt && !note.textContent)
    note.textContent = 'No trains predicted right now.';
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

dash.refresh(120, load);
dash.onProps(load);
