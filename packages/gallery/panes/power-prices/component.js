// Asks the ENTSO-E Transparency Platform every hour for today's and tomorrow's day-ahead prices
// in one bidding zone and shows the price now, today's low and high, and a step chart.
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3600000;
const chart = document.getElementById('chart');
const nowEl = document.getElementById('now');
const sub = document.getElementById('sub');
const slotEl = document.getElementById('slot');
const range = document.getElementById('range');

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
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return local - Math.floor(t / 60000) * 60000;
}

/** The UTC time of local midnight starting the zone's day that contains t. */
function midnight(tz, t) {
  const d = new Date(t + offset(tz, t));
  const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return m - offset(tz, m - offset(tz, m));
}

function stamp(t) {
  return new Date(t).toISOString().slice(0, 16).replace(/[-T:]/gu, '');
}

function clock(tz, t) {
  return new Date(t).toLocaleTimeString('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
  });
}

function child(el, name) {
  return [...el.children].find((c) => c.localName === name);
}

function text(el, name) {
  return (el && child(el, name)?.textContent?.trim()) ?? '';
}

/** Day-ahead prices from a Publication_MarketDocument, at the finest resolution present. */
function prices(doc) {
  const byRes = new Map();
  for (const ts of [...doc.getElementsByTagName('TimeSeries')]) {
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
        const v = Number(text(p, 'price.amount'));
        if (pos >= 1 && pos <= n && Number.isFinite(v)) values[pos - 1] = v;
      }
      // Curve type A03 leaves out a position whose price repeats the one before it.
      if (a03) for (let i = 1; i < n; i++) if (Number.isNaN(values[i])) values[i] = values[i - 1];
      const map = byRes.get(min) ?? new Map();
      values.forEach((v, i) => Number.isFinite(v) && map.set(start + i * step, v));
      byRes.set(min, map);
    }
  }
  const finest = [...byRes.keys()].sort((a, b) => a - b)[0];
  if (finest === undefined) return [];
  return [...byRes.get(finest).entries()]
    .map(([t, v]) => ({ t, v, step: finest * 60000 }))
    .sort((a, b) => a.t - b.t);
}

/** The ENTSO-E reason text of an acknowledgement (an error or "no data"), if the body is one. */
function reason(doc) {
  if (doc.documentElement?.localName !== 'Acknowledgement_MarketDocument') return '';
  return doc.getElementsByTagName('text')[0]?.textContent?.trim() || 'No data for this request.';
}

async function load() {
  const z = zone();
  document.getElementById('zone').textContent = `Power price · ${z.code}`;
  const start = midnight(z.tz, Date.now());
  const q = new URLSearchParams({
    documentType: 'A44',
    in_Domain: z.eic,
    out_Domain: z.eic,
    'contract_MarketAgreement.type': 'A01',
    periodStart: stamp(start),
    periodEnd: stamp(start + 48 * HOUR),
  });
  try {
    const res = await dash.fetch(
      `https://web-api.tp.entsoe.eu/api?securityToken={{secrets.ENTSOE_TOKEN}}&${q}`,
      { cache: 1800 },
    );
    const body = await res.text();
    const doc = new DOMParser().parseFromString(body, 'application/xml');
    if (res.status === 401) return show('Add your ENTSO-E security token in settings.');
    const why = reason(doc);
    if (why) return show(`ENTSO-E: ${why.slice(0, 140)}`);
    if (!res.ok) return show(`ENTSO-E answered ${res.status}. Trying again in an hour.`);
    render(prices(doc), z, start);
  } catch (err) {
    dash.log('ENTSO-E call failed:', err?.code ?? err);
    show('Could not reach ENTSO-E.');
  }
}

function show(message) {
  sub.textContent = message;
  nowEl.textContent = '–';
  slotEl.textContent = '';
}

function render(all, z, start) {
  const now = Date.now();
  const today = all.filter((p) => p.t >= start && p.t < start + 24 * HOUR);
  if (today.length === 0) {
    chart.replaceChildren();
    return show('No prices for today yet.');
  }
  const current = all.find((p) => p.t <= now && now < p.t + p.step);
  const ct = (v) => (v / 10).toFixed(1);
  nowEl.textContent = current ? ct(current.v) : '–';
  slotEl.textContent = current
    ? `${clock(z.tz, current.t)}–${clock(z.tz, current.t + current.step)}`
    : '';
  const low = today.reduce((a, b) => (b.v < a.v ? b : a));
  const high = today.reduce((a, b) => (b.v > a.v ? b : a));
  sub.textContent = [
    current ? `€${current.v.toFixed(2)}/MWh` : 'No price for this slot',
    `low ${ct(low.v)} at ${clock(z.tz, low.t)}`,
    `high ${ct(high.v)} at ${clock(z.tz, high.t)}`,
  ].join(' · ');
  const tomorrow = all.some((p) => p.t >= start + 24 * HOUR);
  range.textContent = tomorrow ? 'Today and tomorrow' : 'Today · tomorrow after about 13:00 CET';
  draw(
    all.filter((p) => p.t >= start && p.t < start + (tomorrow ? 48 : 24) * HOUR),
    start,
    tomorrow ? 48 : 24,
    now,
  );
}

function svg(name, attrs) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function draw(points, start, hours, now) {
  const W = 300;
  const H = 90;
  const lo = Math.min(0, ...points.map((p) => p.v));
  const hi = Math.max(1, ...points.map((p) => p.v));
  const x = (t) => (((t - start) / (hours * HOUR)) * W).toFixed(2);
  const y = (v) => (H - 2 - ((v - lo) / (hi - lo)) * (H - 6)).toFixed(2);
  let d = '';
  for (const p of points) d += `${d ? 'L' : 'M'}${x(p.t)} ${y(p.v)}H${x(p.t + p.step)}`;
  const first = points[0];
  const last = points[points.length - 1];
  const cheapest = points.reduce((a, b) => (b.v < a.v ? b : a));
  const parts = [
    svg('path', { class: 'area', d: `${d}V${y(lo)}H${x(first.t)}Z` }),
    svg('rect', {
      class: 'low',
      x: x(cheapest.t),
      y: y(cheapest.v),
      width: Math.max(1.5, Number(x(cheapest.t + cheapest.step)) - Number(x(cheapest.t))),
      height: Math.max(1, Number(y(lo)) - Number(y(cheapest.v))),
    }),
    svg('path', { class: 'line', d }),
  ];
  if (lo < 0) parts.push(svg('line', { class: 'zero', x1: 0, x2: W, y1: y(0), y2: y(0) }));
  if (hours === 48) parts.push(svg('line', { class: 'split', x1: W / 2, x2: W / 2, y1: 0, y2: H }));
  if (now >= first.t && now < last.t + last.step)
    parts.push(svg('line', { class: 'now', x1: x(now), x2: x(now), y1: 0, y2: H }));
  chart.replaceChildren(...parts);
  chart.setAttribute(
    'aria-label',
    `Day-ahead prices for ${hours === 48 ? 'today and tomorrow' : 'today'}, from ${(cheapest.v / 10).toFixed(1)} to ${(Math.max(...points.map((p) => p.v)) / 10).toFixed(1)} cents per kWh`,
  );
}

dash.refresh(3600, load);
dash.onProps(() => void load());
