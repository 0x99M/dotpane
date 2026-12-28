// A BART board for several stations at once (one BART API call for the whole system), with a
// line filter, the current service advisories and the elevators that are out of service.
const board = document.getElementById('board');
const advEl = document.getElementById('advisories');
const elevEl = document.getElementById('elevators');
const linesEl = document.getElementById('lines');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const NAMES = {
  '12TH': '12th St./Oakland City Center',
  '16TH': '16th St./Mission',
  '19TH': '19th St./Oakland',
  '24TH': '24th St./Mission',
  ANTC: 'Antioch',
  ASHB: 'Ashby',
  BALB: 'Balboa Park',
  BAYF: 'Bay Fair',
  BERY: 'Berryessa/North San Jose',
  CAST: 'Castro Valley',
  CIVC: 'Civic Center/UN Plaza',
  COLS: 'Coliseum',
  COLM: 'Colma',
  CONC: 'Concord',
  DALY: 'Daly City',
  DBRK: 'Downtown Berkeley',
  DUBL: 'Dublin/Pleasanton',
  DELN: 'El Cerrito del Norte',
  PLZA: 'El Cerrito Plaza',
  EMBR: 'Embarcadero',
  FRMT: 'Fremont',
  FTVL: 'Fruitvale',
  GLEN: 'Glen Park',
  HAYW: 'Hayward',
  LAFY: 'Lafayette',
  LAKE: 'Lake Merritt',
  MCAR: 'MacArthur',
  MLBR: 'Millbrae',
  MLPT: 'Milpitas',
  MONT: 'Montgomery St.',
  NBRK: 'North Berkeley',
  NCON: 'North Concord/Martinez',
  OAKL: 'Oakland International Airport',
  ORIN: 'Orinda',
  PCTR: 'Pittsburg Center',
  PITT: 'Pittsburg/Bay Point',
  PHIL: 'Pleasant Hill/Contra Costa Centre',
  POWL: 'Powell St.',
  RICH: 'Richmond',
  ROCK: 'Rockridge',
  SBRN: 'San Bruno',
  SFIA: 'San Francisco International Airport',
  SANL: 'San Leandro',
  SHAY: 'South Hayward',
  SSAN: 'South San Francisco',
  UCTY: 'Union City',
  WCRK: 'Walnut Creek',
  WARM: 'Warm Springs/South Fremont',
  WDUB: 'West Dublin/Pleasanton',
  WOAK: 'West Oakland',
};

class Problem extends Error {}

let stations = [];
let advisories = [];
let elevators = [];
let fetchedAt = 0;
let infoAt = 0;
let timer = 0;
const hidden = new Set();

function list(value) {
  if (Array.isArray(value)) return value;
  return value && typeof value === 'object' ? [value] : [];
}

function cdata(v) {
  return String(v?.['#cdata-section'] ?? v ?? '').trim();
}

/** Turns the setting (abbreviations or names) into up to 6 known station codes. */
function wanted() {
  const raw = Array.isArray(dash.props.stations) ? dash.props.stations : [];
  const out = [];
  for (const item of raw) {
    const text = String(item ?? '').trim();
    const up = text.toUpperCase();
    const code = NAMES[up]
      ? up
      : Object.keys(NAMES).find((k) => NAMES[k].toLowerCase().startsWith(text.toLowerCase()));
    if (text && code && !out.includes(code)) out.push(code);
  }
  return out.slice(0, 6);
}

async function call(cmd, extra = '') {
  const file = cmd === 'etd' ? 'etd' : 'bsa';
  const res = await dash.fetch(
    `https://api.bart.gov/api/${file}.aspx?cmd=${cmd}${extra}&json=y&key={{secrets.BART_KEY}}`,
    { cache: cmd === 'etd' ? 60 : 300 },
  );
  /** @type {any} */
  const json = await res.json().catch(() => null);
  if (json?.root?.message?.error || [400, 401, 403].includes(res.status))
    throw new Problem('BART refused the key — check it in settings.');
  if (!res.ok) throw new Problem(`BART answered ${res.status}.`);
  return json?.root ?? {};
}

async function load() {
  const codes = wanted();
  if (!codes.length) {
    note.textContent = 'Add BART station codes (such as EMBR) in settings.';
    return;
  }
  try {
    const root = await call('etd', '&orig=ALL');
    const now = Date.now();
    const per = Math.min(10, Math.max(1, Number(dash.props.perStation) || 4));
    const byCode = new Map(list(root.station).map((s) => [String(s?.abbr ?? ''), s]));
    stations = codes.map((code) => {
      const s = byCode.get(code) ?? {};
      return {
        code,
        name: String(s.name ?? NAMES[code]),
        per,
        groups: list(s.etd).map((etd) => ({
          dest: String(etd?.destination ?? 'Train'),
          trains: list(etd?.estimate)
            .filter((e) => e?.cancelflag !== '1')
            .map((e) => {
              const min = e?.minutes === 'Leaving' ? 0 : Number(e?.minutes);
              return {
                at: now + (Number.isFinite(min) ? min : 0) * 60000,
                hex: /^#[0-9a-f]{6}$/i.test(String(e?.hexcolor)) ? String(e.hexcolor) : '#1a1c1f',
                line: String(e?.color ?? 'Other'),
                platform: String(e?.platform ?? ''),
                cars: Number(e?.length) || 0,
                late: Math.round((Number(e?.delay) || 0) / 60),
                bike: e?.bikeflag === '1',
              };
            }),
        })),
      };
    });
    fetchedAt = now;
    note.textContent = '';
    if (now - infoAt > 14 * 60000) {
      infoAt = now;
      const [bsa, elev] = await Promise.all([call('bsa'), call('elev')]);
      advisories = list(bsa.bsa)
        .map((b) => ({
          station: String(b?.station ?? ''),
          type: String(b?.type ?? ''),
          text: cdata(b?.description),
          posted: String(b?.posted ?? ''),
        }))
        .filter((b) => b.text && !/^No delays reported/i.test(b.text));
      elevators = list(elev.bsa)
        .map((b) => ({ station: String(b?.station ?? ''), text: cdata(b?.description) }))
        .filter((b) => b.text && b.station !== 'ALL');
    }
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

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderLines() {
  const seen = new Map();
  for (const s of stations)
    for (const g of s.groups)
      for (const t of g.trains) if (!seen.has(t.line)) seen.set(t.line, t.hex);
  linesEl.replaceChildren(
    ...[...seen].map(([line, hex]) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!hidden.has(line)));
      const dot = el('i');
      dot.style.background = hex;
      b.append(dot, line.charAt(0) + line.slice(1).toLowerCase());
      b.addEventListener('click', () => {
        if (hidden.has(line)) hidden.delete(line);
        else hidden.add(line);
        render();
      });
      return b;
    }),
  );
}

function renderBoard() {
  board.replaceChildren(
    ...stations.map((s) => {
      const card = el('section', 'card');
      const h = el('h3', '', s.name);
      h.append(el('small', '', s.code));
      const ul = el('ul');
      const rows = s.groups
        .map((g) => ({
          ...g,
          trains: g.trains.filter((t) => t.at > Date.now() - 45000 && !hidden.has(t.line)),
        }))
        .filter((g) => g.trains.length)
        .sort((a, b) => a.trains[0].at - b.trains[0].at)
        .slice(0, s.per);
      for (const g of rows) {
        const first = g.trains[0];
        const li = el('li', 'row');
        const badge = el('span', 'badge', first.platform ? `P${first.platform}` : '·');
        badge.style.background = first.hex;
        badge.style.color = /ffff|ff99/i.test(first.hex) ? '#1a1c1f' : '#fff';
        const where = el('span', 'where', g.dest);
        const bits = [];
        if (first.cars) bits.push(`${first.cars} cars`);
        if (!first.bike) bits.push('no bikes');
        const small = el('small', '', bits.join(' · '));
        if (first.late > 0) {
          small.textContent = `${first.late} min late · ${small.textContent}`;
          small.className = 'warn';
        }
        where.append(small);
        const times = el('span', 'times');
        g.trains.slice(0, 3).forEach((t, i) => {
          const m = minutes(t.at);
          const node = el(
            i === 0 ? 'b' : 'span',
            i === 0 && m <= 0 ? 'now' : '',
            m <= 0 ? 'Now' : `${m} min`,
          );
          if (i > 0) times.append(' · ');
          times.append(node);
        });
        li.append(badge, where, times);
        ul.append(li);
      }
      card.append(h, rows.length ? ul : el('p', 'empty', 'No trains predicted right now.'));
      return card;
    }),
  );
}

function renderInfo() {
  const mine = new Set(stations.map((s) => s.code));
  const advItems = advisories.map((a) => {
    const li = el('li');
    if (mine.has(a.station)) li.className = 'mine';
    const b = el('b');
    b.append(
      el('span', 'tag', a.type || 'Advisory'),
      a.station === 'BART' ? 'Systemwide' : a.station,
    );
    li.append(b, el('p', '', a.text));
    if (a.posted) li.append(el('p', '', `Posted ${a.posted}`));
    return li;
  });
  advEl.replaceChildren(
    ...(advItems.length ? advItems : [el('li', 'empty', 'No delays reported.')]),
  );
  const elevItems = elevators
    .slice()
    .sort((a, b) => Number(mine.has(b.station)) - Number(mine.has(a.station)))
    .map((e) => {
      const li = el('li', mine.has(e.station) ? 'mine' : '');
      const b = el('b');
      b.append(el('span', 'tag', e.station || 'BART'), NAMES[e.station] ?? 'Elevator');
      li.append(b, el('p', '', e.text));
      return li;
    });
  elevEl.replaceChildren(
    ...(elevItems.length ? elevItems : [el('li', 'empty', 'All elevators are in service.')]),
  );
  document.getElementById('adv-count').textContent = advisories.length
    ? String(advisories.length)
    : '';
  document.getElementById('elev-count').textContent = elevators.length
    ? String(elevators.length)
    : '';
}

function render() {
  clearTimeout(timer);
  renderLines();
  renderBoard();
  renderInfo();
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]'))
      t.setAttribute('aria-selected', String(t === tab));
    const name = tab.getAttribute('data-tab');
    for (const view of document.querySelectorAll('.view'))
      /** @type {HTMLElement} */ (view).hidden = view.id !== name;
    linesEl.hidden = name !== 'board';
  });

dash.refresh(180, load);
dash.onProps(() => {
  infoAt = 0;
  load();
});
