// Shows the newest value of one FRED series with its change since the previous release and over
// a year. Observations are asked hourly; the series' title, units and frequency once a day.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.stlouisfed.org/fred';
const KEY = '&api_key={{secrets.FRED_KEY}}&file_type=json';
const DAY_MS = 86_400_000;
let series = 'UNRATE';
let yearly = false;

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const ms = (d) => new Date(`${d}T00:00:00Z`).getTime();

function label(date, freq) {
  const d = new Date(ms(date));
  const f = String(freq ?? 'M').charAt(0);
  if (f === 'A') return String(d.getUTCFullYear());
  if (f === 'Q') return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
  if (f === 'M' || f === 'S')
    return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function fmt(v) {
  if (!Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : abs >= 10 ? 2 : 3;
  return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** Percent series change in points; others in their unit and per cent. */
function change(now, then, percentUnits) {
  if (!Number.isFinite(now) || !Number.isFinite(then)) return '–';
  const d = now - then;
  const sign = d > 0 ? '+' : d < 0 ? '−' : '±';
  if (percentUnits) return `${sign}${fmt(Math.abs(d))} pt`;
  const pct = then !== 0 ? (d / Math.abs(then)) * 100 : NaN;
  return `${sign}${fmt(Math.abs(d))}${Number.isFinite(pct) ? ` (${sign}${Math.abs(pct).toFixed(1)}%)` : ''}`;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

async function call(path) {
  const res = await dash.fetch(`${API}${path}${KEY}`, { cache: 3600 });
  /** @type {any} */
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const why = typeof body?.error_message === 'string' ? body.error_message.trim() : '';
    throw Object.assign(new Error(why || `FRED answered ${res.status}`), { status: res.status });
  }
  return body;
}

async function meta(id) {
  const key = `meta:${id}`;
  /** @type {any} */
  const saved = await dash.storage.get(key);
  const today = iso(Date.now());
  if (saved?.at === today && saved.s) return saved.s;
  const body = await call(`/series?series_id=${encodeURIComponent(id)}`);
  const s = Array.isArray(body?.seriess) ? body.seriess[0] : null;
  if (s) await dash.storage.set(key, { at: today, s });
  return s ?? saved?.s ?? null;
}

function errorText(err) {
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your FRED API key in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'FRED took too long — trying again soon';
  if (err.code) return `FRED call failed (${err.code})`;
  return err.message || 'Could not read the series';
}

async function load() {
  const id = series;
  const pc1 = yearly;
  $('id').textContent = id;
  try {
    const s = await meta(id);
    if (id !== series) return;
    $('title').textContent = s?.title ?? id;
    const start = iso(Date.now() - 800 * DAY_MS);
    const body = await call(
      `/series/observations?series_id=${encodeURIComponent(id)}&sort_order=desc&observation_start=${start}&units=${pc1 ? 'pc1' : 'lin'}`,
    );
    if (id !== series || pc1 !== yearly) return;
    const obs = (Array.isArray(body?.observations) ? body.observations : [])
      .map((o) => ({ date: String(o.date), v: Number(o.value) }))
      .filter((o) => Number.isFinite(o.v));
    const [latest, previous] = obs;
    if (!latest) {
      $('value').textContent = '–';
      return say('No recent observations for this series', true);
    }
    const percentUnits = pc1 || /percent/i.test(String(s?.units ?? ''));
    $('value').textContent = fmt(latest.v);
    $('unit').textContent = pc1 ? '% vs a year ago' : String(s?.units_short ?? '');
    const freq = s?.frequency_short ?? 'M';
    $('date').textContent =
      `${label(latest.date, freq)}${s?.seasonal_adjustment_short ? ` · ${s.seasonal_adjustment_short}` : ''}`;
    $('prevLabel').textContent = previous
      ? `Since ${label(previous.date, freq)}`
      : 'Since previous';
    $('prev').textContent = previous ? change(latest.v, previous.v, percentUnits) : '–';
    const target = ms(latest.date) - 365 * DAY_MS;
    let ago = null;
    for (const o of obs)
      if (!ago || Math.abs(ms(o.date) - target) < Math.abs(ms(ago.date) - target)) ago = o;
    const gap = ago ? Math.abs(ms(ago.date) - target) / DAY_MS : Infinity;
    $('year').textContent = gap <= 45 ? change(latest.v, ago.v, percentUnits) : '–';
    const updated = s?.last_updated ? String(s.last_updated).slice(0, 10) : '';
    say(updated ? `FRED · updated ${updated}` : 'FRED');
  } catch (err) {
    if (id === series) say(errorText(err), true);
  }
}

function setProps(props) {
  series =
    String(props.series ?? '')
      .trim()
      .toUpperCase() || 'UNRATE';
  yearly = props.units === 'Change from a year ago';
}

setProps(dash.props);
dash.refresh(3600, load);
dash.onProps((props) => {
  setProps(props);
  void load();
});
