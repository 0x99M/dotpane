// Every hour asks ENTSO-E for a bidding zone's day-ahead prices (past 6 days, today, tomorrow)
// and its generation per type (past 24 h): a week chart, a cheapest-hours finder and the mix.
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const chart = document.getElementById('chart');
const best = document.getElementById('best');
const stats = document.getElementById('stats');
const mixList = document.getElementById('mix');
const green = document.getElementById('green');

/** Zone code → EIC area code and local time zone. */
const ZONES = {
  'DE-LU': ['10Y1001A1001A82H', 'Europe/Berlin'],
  AT: ['10YAT-APG------L', 'Europe/Vienna'],
  BE: ['10YBE----------2', 'Europe/Brussels'],
  CZ: ['10YCZ-CEPS-----N', 'Europe/Prague'],
  DK1: ['10YDK-1--------W', 'Europe/Copenhagen'],
  DK2: ['10YDK-2--------M', 'Europe/Copenhagen'],
  FI: ['10YFI-1--------U', 'Europe/Helsinki'],
  FR: ['10YFR-RTE------C', 'Europe/Paris'],
  HU: ['10YHU-MAVIR----U', 'Europe/Budapest'],
  'IT-North': ['10Y1001A1001A73I', 'Europe/Rome'],
  NL: ['10YNL----------L', 'Europe/Amsterdam'],
  NO1: ['10YNO-1--------2', 'Europe/Oslo'],
  NO2: ['10YNO-2--------T', 'Europe/Oslo'],
  PL: ['10YPL-AREA-----S', 'Europe/Warsaw'],
  PT: ['10YPT-REN------W', 'Europe/Lisbon'],
  ES: ['10YES-REE------0', 'Europe/Madrid'],
  SE3: ['10Y1001A1001A46L', 'Europe/Stockholm'],
  SE4: ['10Y1001A1001A47J', 'Europe/Stockholm'],
  CH: ['10YCH-SWISSGRIDZ', 'Europe/Zurich'],
};
const RESOLUTION = { PT15M: 15, PT30M: 30, PT60M: 60 };
/** ENTSO-E production types; `true` marks renewable sources. */
const FUELS = {
  B01: ['Biomass', true],
  B02: ['Lignite', false],
  B03: ['Coal-derived gas', false],
  B04: ['Gas', false],
  B05: ['Hard coal', false],
  B06: ['Oil', false],
  B07: ['Oil shale', false],
  B08: ['Peat', false],
  B09: ['Geothermal', true],
  B10: ['Pumped storage', false],
  B11: ['Run-of-river hydro', true],
  B12: ['Reservoir hydro', true],
  B13: ['Marine', true],
  B14: ['Nuclear', false],
  B15: ['Other renewable', true],
  B16: ['Solar', true],
  B17: ['Waste', false],
  B18: ['Wind offshore', true],
  B19: ['Wind onshore', true],
  B20: ['Other', false],
  B25: ['Energy storage', false],
};

let hours = 3;
let state = { z: zone(), prices: [], start: 0 };

function zone() {
  const code = /\(([^)]+)\)\s*$/u.exec(String(dash.props.zone ?? ''))?.[1] ?? 'DE-LU';
  const [eic, tz] = ZONES[code] ?? ZONES['DE-LU'];
  return { code: ZONES[code] ? code : 'DE-LU', eic, tz };
}

/** Milliseconds the zone's clock is ahead of UTC at time t. */
function offset(tz, t) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(t)
      .map((x) => [x.type, x.value]),
  );
  return (
    Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(t / 60000) * 60000
  );
}

function midnight(tz, t) {
  const d = new Date(t + offset(tz, t));
  const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return m - offset(tz, m - offset(tz, m));
}

function stamp(t) {
  return new Date(t).toISOString().slice(0, 16).replace(/[-T:]/gu, '');
}

function when(tz, t, withDay) {
  return new Date(t).toLocaleString('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    ...(withDay ? { weekday: 'short' } : {}),
  });
}

function child(el, name) {
  return [...el.children].find((c) => c.localName === name);
}

function text(el, name) {
  return (el && child(el, name)?.textContent?.trim()) ?? '';
}

/** Every point of one TimeSeries element, forward-filling positions curve type A03 leaves out. */
function series(ts, tag) {
  const out = [];
  const a03 = text(ts, 'curveType') === 'A03';
  for (const period of [...ts.getElementsByTagName('Period')]) {
    const interval = child(period, 'timeInterval');
    const start = Date.parse(text(interval, 'start'));
    const end = Date.parse(text(interval, 'end'));
    const min = RESOLUTION[text(period, 'resolution')];
    if (!min || !Number.isFinite(start)) continue;
    const step = min * 60000;
    const points = [...period.children].filter((c) => c.localName === 'Point');
    const last = Math.max(0, ...points.map((p) => Number(text(p, 'position')) || 0));
    const n = Number.isFinite(end) ? Math.round((end - start) / step) : last;
    const values = Array.from({ length: n }, () => NaN);
    for (const p of points) {
      const pos = Number(text(p, 'position'));
      const v = Number(text(p, tag));
      if (pos >= 1 && pos <= n && Number.isFinite(v)) values[pos - 1] = v;
    }
    if (a03) for (let i = 1; i < n; i++) if (Number.isNaN(values[i])) values[i] = values[i - 1];
    values.forEach((v, i) => Number.isFinite(v) && out.push({ t: start + i * step, v, step }));
  }
  return out;
}

/** Hourly average prices at the finest resolution the document has. */
function hourly(doc) {
  const all = [...doc.getElementsByTagName('TimeSeries')].flatMap((ts) =>
    series(ts, 'price.amount'),
  );
  const finest = Math.min(...all.map((p) => p.step));
  const byHour = new Map();
  for (const p of all.filter((x) => x.step === finest)) {
    const h = Math.floor(p.t / HOUR) * HOUR;
    const slots = byHour.get(h) ?? new Map();
    slots.set(p.t, p.v);
    byHour.set(h, slots);
  }
  return [...byHour.entries()]
    .map(([t, slots]) => ({ t, v: [...slots.values()].reduce((a, b) => a + b, 0) / slots.size }))
    .sort((a, b) => a.t - b.t);
}

function reason(doc) {
  if (doc.documentElement?.localName !== 'Acknowledgement_MarketDocument') return '';
  return doc.getElementsByTagName('text')[0]?.textContent?.trim() || 'No data for this request.';
}

async function call(params) {
  const q = new URLSearchParams(params);
  const res = await dash.fetch(
    `https://web-api.tp.entsoe.eu/api?securityToken={{secrets.ENTSOE_TOKEN}}&${q}`,
    { cache: 1800 },
  );
  const doc = new DOMParser().parseFromString(await res.text(), 'application/xml');
  if (res.status === 401) throw new Error('Add your ENTSO-E security token in settings.');
  const why = reason(doc);
  if (why) throw new Error(`ENTSO-E: ${why.slice(0, 140)}`);
  if (!res.ok) throw new Error(`ENTSO-E answered ${res.status}. Trying again in an hour.`);
  return doc;
}

async function load() {
  const z = zone();
  document.getElementById('zone').textContent = `Day-ahead price · ${z.code}`;
  const today = midnight(z.tz, Date.now());
  const start = midnight(z.tz, today - 6 * DAY + 12 * HOUR);
  const hour = Math.floor(Date.now() / HOUR) * HOUR;
  const [priceDoc, mixDoc] = await Promise.allSettled([
    call({
      documentType: 'A44',
      in_Domain: z.eic,
      out_Domain: z.eic,
      'contract_MarketAgreement.type': 'A01',
      periodStart: stamp(start),
      periodEnd: stamp(today + 2 * DAY),
    }),
    call({
      documentType: 'A75',
      processType: 'A16',
      in_Domain: z.eic,
      periodStart: stamp(hour - DAY),
      periodEnd: stamp(hour),
    }),
  ]);
  if (priceDoc.status === 'fulfilled') {
    state = { z, prices: hourly(priceDoc.value), start };
    renderPrices();
  } else {
    fail(priceDoc.reason);
  }
  if (mixDoc.status === 'fulfilled') renderMix(mixDoc.value);
  else {
    green.textContent = '';
    const li = document.createElement('li');
    li.textContent = message(mixDoc.reason);
    mixList.replaceChildren(li);
  }
}

function message(err) {
  if (err?.name === 'DashError') {
    dash.log('ENTSO-E call failed:', err.code);
    return 'Could not reach ENTSO-E.';
  }
  return err instanceof Error ? err.message : 'Could not read the ENTSO-E answer.';
}

function fail(err) {
  best.textContent = message(err);
  document.getElementById('now').textContent = '–';
  stats.textContent = '';
}

function ct(v) {
  return (v / 10).toFixed(1);
}

function cheapest(prices, n) {
  const now = Date.now();
  const ahead = prices.filter((p) => p.t + HOUR > now);
  let found = null;
  for (let i = 0; i + n <= ahead.length; i++) {
    const run = ahead.slice(i, i + n);
    if (run[n - 1].t - run[0].t !== (n - 1) * HOUR) continue;
    const avg = run.reduce((a, p) => a + p.v, 0) / n;
    if (found === null || avg < found.avg) found = { t: run[0].t, avg };
  }
  return found;
}

function renderPrices() {
  const { z, prices, start } = state;
  const now = Date.now();
  if (prices.length === 0) {
    best.textContent = 'No prices for this zone yet.';
    chart.replaceChildren();
    return;
  }
  const current = prices.find((p) => p.t <= now && now < p.t + HOUR);
  document.getElementById('now').textContent = current ? ct(current.v) : '–';
  const win = cheapest(prices, hours);
  best.textContent = win
    ? `Cheapest ${hours} h ahead: ${when(z.tz, win.t, true)}–${when(z.tz, win.t + hours * HOUR, false)} · avg ${ct(win.avg)} ct/kWh`
    : `Not enough prices ahead for ${hours} h yet.`;
  const past = prices.filter((p) => p.t < midnight(z.tz, now) + DAY);
  const week = past.length > 0 ? past : prices;
  const low = week.reduce((a, b) => (b.v < a.v ? b : a));
  const high = week.reduce((a, b) => (b.v > a.v ? b : a));
  const avg = week.reduce((a, p) => a + p.v, 0) / week.length;
  stats.textContent = `7-day avg ${ct(avg)} · low ${ct(low.v)} ${when(z.tz, low.t, true)} · high ${ct(high.v)} ${when(z.tz, high.t, true)} (ct/kWh)`;
  draw(prices, start, win, avg);
}

function svg(name, attrs) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function draw(prices, start, win, avg) {
  const { z } = state;
  const W = 800;
  const H = 140;
  const last = prices[prices.length - 1].t + HOUR;
  const days = Math.max(1, Math.round((last - start) / DAY));
  const end = start + days * DAY;
  const lo = Math.min(0, ...prices.map((p) => p.v));
  const hi = Math.max(1, ...prices.map((p) => p.v));
  const x = (t) => (((t - start) / (end - start)) * W).toFixed(1);
  const y = (v) => (H - 2 - ((v - lo) / (hi - lo)) * (H - 8)).toFixed(1);
  let d = '';
  for (const p of prices) d += `${d ? 'L' : 'M'}${x(p.t)} ${y(p.v)}H${x(p.t + HOUR)}`;
  const parts = [svg('path', { class: 'area', d: `${d}V${y(lo)}H${x(prices[0].t)}Z` })];
  if (win)
    parts.push(
      svg('rect', {
        class: 'win',
        x: x(win.t),
        y: 0,
        width: Math.max(2, Number(x(win.t + hours * HOUR)) - Number(x(win.t))),
        height: H,
      }),
    );
  const labels = [];
  const today = midnight(z.tz, Date.now());
  for (let i = 0; i < days; i++) {
    const t = midnight(z.tz, start + i * DAY + 12 * HOUR);
    if (i > 0) parts.push(svg('line', { class: 'split', x1: x(t), x2: x(t), y1: 0, y2: H }));
    const span = document.createElement('span');
    span.textContent =
      t === today
        ? 'Today'
        : new Date(t + 12 * HOUR).toLocaleDateString('en-GB', { timeZone: z.tz, weekday: 'short' });
    span.classList.toggle('today', t === today);
    labels.push(span);
  }
  document.getElementById('days').replaceChildren(...labels);
  if (lo < 0) parts.push(svg('line', { class: 'zero', x1: 0, x2: W, y1: y(0), y2: y(0) }));
  parts.push(svg('line', { class: 'avg', x1: 0, x2: W, y1: y(avg), y2: y(avg) }));
  parts.push(svg('path', { class: 'line', d }));
  const now = Date.now();
  if (now >= start && now < end)
    parts.push(svg('line', { class: 'now', x1: x(now), x2: x(now), y1: 0, y2: H }));
  chart.replaceChildren(...parts);
  chart.setAttribute(
    'aria-label',
    `Hourly day-ahead prices over ${days} days, from ${ct(Math.min(...prices.map((p) => p.v)))} to ${ct(hi)} cents per kWh`,
  );
}

function renderMix(doc) {
  const totals = new Map();
  for (const ts of [...doc.getElementsByTagName('TimeSeries')]) {
    // Series with an "out" domain are consumption (pumping, charging), not generation.
    if (child(ts, 'outBiddingZone_Domain.mRID')) continue;
    const psr = ts.getElementsByTagName('psrType')[0]?.textContent?.trim() ?? '';
    const points = series(ts, 'quantity');
    if (points.length === 0) continue;
    const energy = points.reduce((a, p) => a + (p.v * p.step) / HOUR, 0);
    totals.set(psr, (totals.get(psr) ?? 0) + energy);
  }
  const sum = [...totals.values()].reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    green.textContent = '';
    const li = document.createElement('li');
    li.textContent = 'No generation data for the past 24 hours yet.';
    mixList.replaceChildren(li);
    return;
  }
  const rows = [...totals.entries()]
    .map(([psr, e]) => ({
      name: FUELS[psr]?.[0] ?? 'Other',
      green: FUELS[psr]?.[1] ?? false,
      share: e / sum,
    }))
    .filter((r) => r.share >= 0.001)
    .sort((a, b) => b.share - a.share);
  const renewable = rows.filter((r) => r.green).reduce((a, r) => a + r.share, 0);
  green.textContent = `${Math.round(renewable * 100)}% renewable`;
  mixList.replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      li.classList.toggle('green', r.green);
      li.innerHTML =
        '<span class="name"></span><span class="pct"></span><span class="bar"><span></span></span>';
      const [name, pct, bar] = li.children;
      name.textContent = r.name;
      pct.textContent = `${(r.share * 100).toFixed(r.share < 0.1 ? 1 : 0)}%`;
      /** @type {HTMLElement} */ (bar.firstElementChild).style.width =
        `${(r.share * 100).toFixed(1)}%`;
      return li;
    }),
  );
}

function press() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-hours]')
  ))
    b.setAttribute('aria-pressed', String(Number(b.dataset.hours) === hours));
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-hours]')
))
  b.addEventListener('click', () => {
    hours = Number(b.dataset.hours);
    press();
    if (state.prices.length > 0) renderPrices();
    dash.storage.set('hours', hours).catch((err) => dash.log('could not save:', err?.code ?? err));
  });

async function start() {
  try {
    const saved = await dash.storage.get('hours');
    if ([1, 2, 3, 4, 6].includes(Number(saved))) hours = Number(saved);
  } catch (err) {
    dash.log('could not read storage:', err?.code ?? err);
  }
  press();
  dash.refresh(3600, load);
}

dash.onProps(() => void load());
void start();
