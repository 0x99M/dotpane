// A space weather desk from NOAA SWPC, refreshed every 15 minutes: a Kp chart for the last day and
// the next three, solar wind speed and field with a stored trend, NOAA scales, and the latest alerts.
const BASE = 'https://services.swpc.noaa.gov/products/';
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const WIND_KEY = 'wind';
let run = 0;
let lastKp = [];

const POLE_LAT = 80.8;
const POLE_LON = -72.7;
const rad = (d) => (d * Math.PI) / 180;

function aurora(kp, lat, lon) {
  const s =
    Math.sin(rad(lat)) * Math.sin(rad(POLE_LAT)) +
    Math.cos(rad(lat)) * Math.cos(rad(POLE_LAT)) * Math.cos(rad(lon - POLE_LON));
  const mag = Math.abs((Math.asin(Math.max(-1, Math.min(1, s))) * 180) / Math.PI);
  const edge = 66.5 - 2 * kp;
  if (mag >= edge) return 'Likely overhead on a dark, clear night (estimate)';
  if (mag >= edge - 4)
    return `Possible low on the ${lat >= 0 ? 'northern' : 'southern'} horizon (estimate)`;
  return `Unlikely; overhead needs about Kp ${Math.ceil((66.5 - mag) / 2)} (estimate)`;
}

const gScale = (kp, scale) =>
  typeof scale === 'string' && /^G[1-5]$/u.test(scale)
    ? scale
    : kp >= 5
      ? `G${Math.min(5, Math.floor(kp) - 4)}`
      : 'G0';

function level(kp) {
  const names = ['Quiet', 'Quiet', 'Quiet', 'Unsettled', 'Active', 'Minor storm'];
  return kp >= 9
    ? 'Extreme storm'
    : kp >= 8
      ? 'Severe storm'
      : kp >= 7
        ? 'Strong storm'
        : kp >= 6
          ? 'Moderate storm'
          : names[Math.floor(kp)];
}

const utc = (tag) => Date.parse(`${String(tag).replace(' ', 'T').replace(/Z?$/u, '')}Z`);
const fmt = (ms, opts) => new Intl.DateTimeFormat(undefined, opts).format(ms);
const short = (ms) => fmt(ms, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

function el(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function status(text) {
  $('status').hidden = !text;
  $('status').textContent = text;
}

async function getJson(path, cache) {
  const res = await dash.fetch(BASE + path, { cache });
  if (!res.ok) throw new Error(`NOAA answered ${res.status}`);
  return res.json();
}

function drawChart(rows, latest) {
  const svg = $('chart');
  const box = svg.getBoundingClientRect();
  const W = Math.max(200, Math.round(box.width) || 400);
  const H = Math.max(80, Math.round(box.height) || 140);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const start = Math.max(0, rows.indexOf(latest) - 7);
  const bars = rows.slice(start, start + 32);
  const left = 18;
  const top = 4;
  const bottom = H - 16;
  const step = (W - left) / Math.max(1, bars.length);
  const y = (kp) => bottom - (Math.min(9, Math.max(0, kp)) / 9) * (bottom - top);
  const nodes = [];
  for (const k of [0, 3, 6, 9]) {
    nodes.push(el('line', { x1: left, x2: W, y1: y(k), y2: y(k), class: 'grid' }));
    nodes.push(el('text', { x: 0, y: y(k) + 3 }, String(k)));
  }
  bars.forEach((r, i) => {
    const x = left + i * step + 1;
    const predicted = r.observed === 'predicted';
    const storm = r.kp >= 5;
    const fill = storm
      ? '#c9f24d'
      : predicted
        ? '#e3f7a8'
        : r.observed === 'estimated'
          ? '#555d6a'
          : '#1a1c1f';
    const stroke = storm ? '#1a1c1f' : predicted ? '#3f5800' : 'none';
    const h = Math.max(1, bottom - y(r.kp));
    const bar = el('rect', {
      x,
      y: bottom - h,
      width: Math.max(1, step - 2),
      height: h,
      rx: 1.5,
      fill,
      stroke,
    });
    bar.append(el('title', {}, `${short(utc(r.time_tag))}: Kp ${r.kp.toFixed(2)} (${r.observed})`));
    nodes.push(bar);
    const t = new Date(utc(r.time_tag));
    if (t.getUTCHours() === 0)
      nodes.push(el('text', { x, y: H - 3 }, fmt(t, { weekday: 'short', timeZone: 'UTC' })));
  });
  nodes.push(el('line', { x1: left, x2: W, y1: y(5), y2: y(5), class: 'g1' }));
  nodes.push(el('text', { x: W - 16, y: y(5) - 3 }, 'G1'));
  const nowX = left + (bars.indexOf(latest) + 1) * step;
  nodes.push(el('line', { x1: nowX, x2: nowX, y1: top, y2: bottom, class: 'now' }));
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `Kp every 3 hours: ${bars.length} bars, the highest ${Math.max(...bars.map((b) => b.kp)).toFixed(1)}`,
  );
}

function showKp(rows) {
  const known = rows.filter((r) => r.observed !== 'predicted');
  const latest = known.at(-1) ?? rows[0];
  if (!latest) return;
  $('kp').textContent = latest.kp.toFixed(1);
  const g = gScale(latest.kp, latest.noaa_scale);
  $('scale').textContent = g;
  $('scale').classList.toggle('storm', g !== 'G0');
  $('level').textContent = level(latest.kp);
  $('updated').textContent =
    `Kp ${latest.observed === 'estimated' ? 'estimated' : 'measured'} ${short(utc(latest.time_tag))}`;
  drawChart(rows, latest);
  const ahead = rows.slice(rows.indexOf(latest) + 1, rows.indexOf(latest) + 9);
  const lat = Number(dash.props.latitude);
  const lon = Number(dash.props.longitude);
  const place = String(dash.props.place ?? '').trim();
  $('where').textContent = `Aurora${place ? ` in ${place}` : ''}, next 24 h`;
  $('chance').textContent =
    Number.isFinite(lat) && Number.isFinite(lon)
      ? aurora(Math.max(latest.kp, ...ahead.map((r) => r.kp)), lat, lon)
      : 'Set a latitude and longitude in settings.';
}

async function showWind(speed, mag) {
  const s = speed[0];
  const m = mag[0];
  if (s && Number.isFinite(s.proton_speed))
    $('speed').textContent = String(Math.round(s.proton_speed));
  if (m && Number.isFinite(m.bz_gsm)) {
    $('bz').textContent = `${m.bz_gsm > 0 ? '+' : ''}${m.bz_gsm}`;
    $('bt').textContent = `Bt ${m.bt} nT${m.bz_gsm <= -5 ? ', southward' : ''}`;
  }
  /** @type {{ t: number, v: number }[]} */
  let samples =
    /** @type {{ t: number, v: number }[] | undefined} */ (
      await dash.storage.get(WIND_KEY).catch(() => undefined)
    ) ?? [];
  if (!Array.isArray(samples)) samples = [];
  if (s && Number.isFinite(s.proton_speed)) {
    const t = utc(s.time_tag);
    if (Number.isFinite(t) && !samples.some((x) => x.t === t)) {
      samples = [...samples, { t, v: s.proton_speed }].slice(-96);
      // A failed save is shown on the pane by the app (LR-88); the chart still draws.
      await dash.storage.set(WIND_KEY, samples).catch(() => undefined);
    }
  }
  const spark = $('spark');
  const pts = samples.filter((x) => Number.isFinite(x.v) && Number.isFinite(x.t));
  if (pts.length < 2) {
    spark.replaceChildren(
      el(
        'text',
        { x: 0, y: 16, 'font-size': 10, fill: '#555d6a', stroke: 'none' },
        'Trend builds up',
      ),
    );
    return;
  }
  const lo = Math.min(...pts.map((p) => p.v)) - 10;
  const hi = Math.max(...pts.map((p) => p.v)) + 10;
  const t0 = pts[0].t;
  const span = Math.max(1, pts.at(-1).t - t0);
  const d = pts
    .map(
      (p, i) =>
        `${i ? 'L' : 'M'}${(((p.t - t0) / span) * 100).toFixed(1)} ${(22 - ((p.v - lo) / (hi - lo)) * 20).toFixed(1)}`,
    )
    .join('');
  spark.replaceChildren(el('path', { d }));
  spark.setAttribute(
    'aria-label',
    `Solar wind speed from ${Math.round(pts[0].v)} to ${Math.round(pts.at(-1).v)} km/s`,
  );
}

function showScales(scales) {
  const rows = [
    ['Now', scales['0'], true],
    ['Today', scales['1'], false],
    [null, scales['2'], false],
    [null, scales['3'], false],
  ];
  $('scales').replaceChildren(
    ...rows
      .filter(([, d]) => d)
      .map(([name, d, now]) => {
        const tr = document.createElement('tr');
        const day =
          name ??
          fmt(Date.parse(`${d.DateStamp}T12:00:00Z`), { weekday: 'short', timeZone: 'UTC' });
        const g = `G${d.G?.Scale ?? '0'}`;
        const cells = now
          ? [day, `R${d.R?.Scale ?? '0'}`, `S${d.S?.Scale ?? '0'}`, g]
          : [
              day,
              d.R?.MinorProb ? `R1+ ${d.R.MinorProb}%` : '–',
              d.S?.Prob ? `S1+ ${d.S.Prob}%` : '–',
              g,
            ];
        tr.replaceChildren(
          ...cells.map((c, i) => {
            const cell = document.createElement(i ? 'td' : 'th');
            cell.textContent = c;
            return cell;
          }),
        );
        return tr;
      }),
  );
}

function headline(message) {
  const lines = String(message)
    .split(/\r?\n/u)
    .map((l) => l.trim());
  const i = lines.findIndex((l) => l.startsWith('Issue Time'));
  return lines.slice(i + 1).find((l) => l !== '') ?? lines[0] ?? 'Alert';
}

function showAlerts(alerts) {
  const recent = alerts
    .filter((a) => a && typeof a.message === 'string')
    .sort((a, b) => utc(b.issue_datetime) - utc(a.issue_datetime))
    .slice(0, 6);
  $('noalerts').hidden = recent.length > 0;
  $('alerts').replaceChildren(
    ...recent.map((a) => {
      const li = document.createElement('li');
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      const when = document.createElement('small');
      const t = utc(a.issue_datetime);
      summary.textContent = headline(a.message).replace(/\s+/gu, ' ');
      when.textContent = Number.isFinite(t) ? `Issued ${short(t)}` : 'Issued';
      summary.append(when);
      const pre = document.createElement('pre');
      pre.textContent = a.message.replace(/\r/gu, '').trim();
      details.append(summary, pre);
      li.append(details);
      return li;
    }),
  );
}

async function load() {
  const withAlerts = run % 4 === 0;
  run += 1;
  const [kp, speed, mag, scales, alerts] = await Promise.allSettled([
    getJson('noaa-planetary-k-index-forecast.json', 600),
    getJson('summary/solar-wind-speed.json', 300),
    getJson('summary/solar-wind-mag-field.json', 300),
    getJson('noaa-scales.json', 600),
    withAlerts ? getJson('alerts.json', 1800) : Promise.resolve(null),
  ]);
  const failed = [kp, speed, mag, scales, alerts].filter((r) => r.status === 'rejected');
  if (kp.status === 'fulfilled' && Array.isArray(kp.value)) {
    lastKp = kp.value.filter((r) => r && Number.isFinite(r.kp) && r.time_tag);
    showKp(lastKp);
  }
  if (
    speed.status === 'fulfilled' &&
    mag.status === 'fulfilled' &&
    Array.isArray(speed.value) &&
    Array.isArray(mag.value)
  )
    await showWind(speed.value, mag.value);
  if (scales.status === 'fulfilled' && scales.value && typeof scales.value === 'object')
    showScales(scales.value);
  if (alerts.status === 'fulfilled' && Array.isArray(alerts.value)) showAlerts(alerts.value);
  if (failed.length > 0) {
    const reason = failed[0].reason;
    dash.log('SWPC call failed:', reason?.code ?? reason);
    status(
      `${failed.length} of NOAA's feeds did not answer (${reason?.code ?? reason?.message ?? 'error'}). Trying again in 15 minutes.`,
    );
  } else status('');
}

dash.refresh(900, load);
dash.onProps(() => {
  run = 0;
  void load();
});
dash.onResize(() => {
  if (lastKp.length > 0) showKp(lastKp);
});
