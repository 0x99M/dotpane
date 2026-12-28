// Arctic or Antarctic sea ice extent from NSIDC's public Sea Ice Service: the newest day against the
// 1981–2010 average for that day of the year, the change over a week and a three-week sparkline.
const API = 'https://nsidc.org/api/seaiceservice/extent';
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const $ = (id) => document.getElementById(id);

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

function doy(date) {
  const t = Date.parse(`${date}T00:00:00Z`);
  return Math.floor((t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / DAY) + 1;
}

async function get(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (!res.ok) throw new Error(`NSIDC answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return json && typeof json === 'object' ? json : {};
}

async function load() {
  const south = dash.props.hemisphere === 'Antarctic';
  const h = south ? 'south' : 'north';
  $('title').textContent = south ? 'Antarctic sea ice' : 'Arctic sea ice';
  const now = Date.now();
  try {
    const [recent, mean] = await Promise.all([
      get(`${API}/${h}/data/?start_date=${iso(now - 21 * DAY)}&end_date=${iso(now)}`),
      get(`${API}/${h}/mean/?start_year=1981&end_year=2010`),
    ]);
    const days = Object.entries(recent)
      .map(([date, v]) => ({ date, v: Number(v) }))
      .filter((d) => /^\d{4}-\d\d-\d\d$/.test(d.date) && Number.isFinite(d.v) && d.v > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (days.length === 0) throw new Error('NSIDC has no recent extent figures.');
    say('');
    render(days, mean);
  } catch (err) {
    dash.log('sea ice failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach NSIDC (${err.code}).`
        : String(err?.message ?? 'NSIDC sent something unexpected.'),
    );
  }
}

function render(days, mean) {
  const last = days[days.length - 1];
  const avg = (date) => {
    const v = Number(mean[String(doy(date))]);
    return Number.isFinite(v) ? v : NaN;
  };
  $('value').textContent = last.v.toFixed(2);
  $('date').textContent = new Date(`${last.date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const a = avg(last.date);
  const anomaly = $('anomaly');
  if (Number.isFinite(a)) {
    const d = last.v - a;
    anomaly.textContent = `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} M km² (${d >= 0 ? '+' : '−'}${Math.abs((d / a) * 100).toFixed(1)}%) vs 1981–2010`;
    anomaly.className = d >= 0 ? 'anomaly above' : 'anomaly';
  } else anomaly.textContent = '';
  const weekAgo = days.find((d) => d.date === iso(Date.parse(`${last.date}T00:00:00Z`) - 7 * DAY));
  if (weekAgo) {
    const d = last.v - weekAgo.v;
    $('week').textContent =
      `${d >= 0 ? 'Gained' : 'Lost'} ${Math.round(Math.abs(d) * 1000).toLocaleString('en-US')} thousand km² in 7 days`;
  } else $('week').textContent = '';
  const means = days.map((d) => avg(d.date));
  const all = [...days.map((d) => d.v), ...means.filter(Number.isFinite)];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = Math.max(0.05, (hi - lo) * 0.15);
  const x = (i) => (days.length > 1 ? (i / (days.length - 1)) * 236 + 2 : 120);
  const y = (v) => 58 - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * 54;
  const pts = days.map((d, i) => `${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join(' ');
  const spark = $('spark');
  spark.replaceChildren(
    svg('polygon', { class: 'area', points: `2,60 ${pts} 238,60` }),
    svg('polyline', { class: 'line', points: pts }),
  );
  const meanPts = means
    .map((v, i) => (Number.isFinite(v) ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : ''))
    .filter(Boolean);
  if (meanPts.length > 1)
    spark.append(svg('polyline', { class: 'mean', points: meanPts.join(' ') }));
  spark.setAttribute(
    'aria-label',
    `Sea ice extent from ${days[0].v.toFixed(2)} to ${last.v.toFixed(2)} million square kilometres over ${days.length} days`,
  );
}

dash.refresh(21600, load);
dash.onProps(load);
