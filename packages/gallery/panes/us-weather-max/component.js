// Several US places from the National Weather Service (keyless): active alerts for every place,
// and for the open tab a 48-hour chart from the hourly forecast plus the seven-day forecast.
const API = 'https://api.weather.gov';
const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const msg = $('msg');
const SEVERITY = ['Extreme', 'Severe', 'Moderate', 'Minor', 'Unknown'];

class Problem extends Error {}

let places = []; // { lat, lon, info?, alerts?, error?, hourly?, week? }
let selected = 0;
let drawn = null;

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
}

function explain(err) {
  if (err instanceof Problem) return err.message;
  if (err?.code) return `Could not reach the Weather Service (${err.code}).`;
  dash.log('forecast failed:', String(err));
  return 'The Weather Service sent something unexpected.';
}

// More than four decimals makes the Weather Service answer with a redirect, which the proxy
// does not follow.
const round4 = (v) => String(Math.round(v * 1e4) / 1e4);

// Only URLs on api.weather.gov are ever called, even if the point answer says otherwise.
function ours(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && url.hostname === 'api.weather.gov' ? url.href : null;
  } catch {
    return null;
  }
}

/** @returns {Promise<any>} */
async function get(url, cache) {
  const res = await dash.fetch(url, { cache });
  if (res.status === 404 && url.includes('/points/'))
    throw new Problem('The Weather Service covers the US only — check the coordinates.');
  if (!res.ok)
    throw new Problem(
      `The Weather Service answered ${res.status}. It usually recovers within minutes.`,
    );
  return res.json();
}

async function point(lat, lon) {
  const key = `point:${lat},${lon}`;
  const saved = /** @type {any} */ (await dash.storage.get(key).catch(() => undefined));
  if (saved && ours(saved.forecast) && ours(saved.hourly)) return saved;
  const body = await get(`${API}/points/${lat},${lon}`, 3600);
  const p = body?.properties ?? {};
  const where = p.relativeLocation?.properties ?? {};
  const info = {
    forecast: ours(p.forecast),
    hourly: ours(p.forecastHourly),
    city: where.city ? String(where.city) : '',
    state: where.state ? String(where.state) : '',
    timeZone: typeof p.timeZone === 'string' ? p.timeZone : '',
  };
  if (!info.forecast || !info.hourly)
    throw new Problem('The Weather Service has no forecast for this point.');
  await dash.storage.set(key, info);
  return info;
}

function parsePlace(text) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(text));
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: round4(lat), lon: round4(lon) };
}

// Clock and calendar formats in the place's own time zone (the viewer's if it is unknown).
function formats(timeZone) {
  const make = (opts) => {
    try {
      return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: timeZone || undefined });
    } catch {
      return new Intl.DateTimeFormat('en-US', opts);
    }
  };
  return {
    hour: make({ hour: 'numeric' }),
    day: make({ year: 'numeric', month: '2-digit', day: '2-digit' }),
    weekday: make({ weekday: 'short' }),
    when: make({ weekday: 'short', hour: 'numeric', minute: '2-digit' }),
  };
}

const label = (p) =>
  p.info ? [p.info.city, p.info.state].filter(Boolean).join(', ') : `${p.lat}, ${p.lon}`;

function renderTabs() {
  $('tabs').replaceChildren(
    ...places.map((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(i === selected));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = label(p);
      b.append(name);
      const count = p.alerts?.length ?? 0;
      if (count > 0) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = String(count);
        badge.title = `${count} active alert${count === 1 ? '' : 's'}`;
        b.append(badge);
      }
      b.addEventListener('click', () => {
        selected = i;
        void dash.storage.set('tab', i);
        renderTabs();
        void show();
      });
      return b;
    }),
  );
}

function el(name, attrs = {}, text) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawChart(hours, f) {
  const svg = $('chart');
  const W = svg.clientWidth > 100 ? svg.clientWidth : 640;
  const H = svg.clientHeight > 50 ? svg.clientHeight : 150;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.replaceChildren();
  if (hours.length < 2) return;
  const temps = hours.map((h) => h.temperature);
  const hi = Math.max(...temps);
  const lo = Math.min(...temps);
  const top = 34;
  const bottom = H - 22;
  const step = W / hours.length;
  const x = (i) => (i + 0.5) * step;
  const y = (t) => top + ((hi - t) / (hi - lo || 1)) * (bottom - top);
  hours.forEach((h, i) => {
    const pop = h.probabilityOfPrecipitation?.value;
    if (Number.isFinite(pop) && pop > 0) {
      const bar = (Math.min(pop, 100) / 100) * (H - 30) * 0.6;
      svg.append(
        el('rect', {
          class: 'rain',
          x: i * step + 0.5,
          y: H - 16 - bar,
          width: Math.max(step - 1, 1),
          height: bar,
        }),
      );
    }
  });
  // A line at each local midnight with the day's name, and the hour every 6 hours below.
  hours.forEach((h, i) => {
    const t = new Date(h.startTime);
    if (i > 0 && f.day.format(t) !== f.day.format(new Date(hours[i - 1].startTime))) {
      svg.append(el('line', { class: 'split', x1: i * step, x2: i * step, y1: 0, y2: H - 14 }));
      if (W - i * step > 30)
        svg.append(el('text', { class: 'label', x: i * step + 4, y: 11 }, f.weekday.format(t)));
    }
    if (i % 6 === 0 && i > 0 && W - x(i) > 16)
      svg.append(
        el(
          'text',
          { class: 'label', x: x(i), y: H - 2, 'text-anchor': 'middle' },
          f.hour.format(t),
        ),
      );
  });
  svg.append(
    el('polyline', {
      class: 'temp',
      points: hours.map((h, i) => `${x(i)},${y(h.temperature)}`).join(' '),
    }),
  );
  const unit = hours[0].temperatureUnit === 'C' ? '°C' : '°F';
  for (const [t, dy] of [
    [hi, -7],
    [lo, 15],
  ]) {
    const i = temps.indexOf(t);
    svg.append(el('circle', { class: 'dot', cx: x(i), cy: y(t), r: 3.5 }));
    const anchor = x(i) < 20 ? 'start' : x(i) > W - 20 ? 'end' : 'middle';
    svg.append(
      el('text', { class: 'value', x: x(i), y: y(t) + dy, 'text-anchor': anchor }, `${t}°`),
    );
  }
  svg.setAttribute('aria-label', `Next 48 hours: between ${lo}${unit} and ${hi}${unit}`);
}

// Day and night periods paired into one row per day: high, low and the higher rain chance.
function renderWeek(periods) {
  const rows = [];
  for (const p of periods) {
    const last = rows.at(-1);
    if (p.isDaytime === false && last && last.lo === undefined && last.hi !== undefined) {
      last.lo = p.temperature;
      last.pop = Math.max(last.pop, p.probabilityOfPrecipitation?.value ?? 0);
    } else
      rows.push({
        name: String(p.name ?? ''),
        sky: String(p.shortForecast ?? ''),
        hi: p.isDaytime === false ? undefined : p.temperature,
        lo: p.isDaytime === false ? p.temperature : undefined,
        pop: p.probabilityOfPrecipitation?.value ?? 0,
      });
  }
  const temp = (v) => (Number.isFinite(v) ? `${v}°` : '–');
  $('days').replaceChildren(
    ...rows.slice(0, 7).map((r) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="day"></span><span class="sky"></span><span class="hl"></span><span class="pop"></span>';
      const [day, sky, hl, pop] = li.children;
      day.textContent = r.name;
      sky.textContent = r.sky;
      hl.textContent = r.hi === undefined ? `– / ${temp(r.lo)}` : `${temp(r.hi)} / ${temp(r.lo)}`;
      pop.textContent = Number.isFinite(r.pop) && r.pop >= 10 ? `${r.pop}%` : '';
      return li;
    }),
  );
}

function renderAlerts(p, f) {
  const list = [...(p.alerts ?? [])].sort(
    (a, b) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity),
  );
  if (list.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = p.alerts ? 'No active alerts here.' : 'Alerts are not available.';
    $('alerts').replaceChildren(li);
    return;
  }
  $('alerts').replaceChildren(
    ...list.map((a) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<div class="event"><span></span><span class="sev"></span></div><div class="headline"></div><div class="until"></div>';
      const [event, headline, until] = li.children;
      event.children[0].textContent = String(a.event ?? 'Alert');
      const sev = SEVERITY.includes(a.severity) ? a.severity : 'Unknown';
      event.children[1].textContent = sev;
      event.children[1].classList.add(sev);
      headline.textContent = String(a.headline ?? a.areaDesc ?? '');
      const end = Date.parse(a.ends ?? a.expires);
      until.textContent = Number.isFinite(end) ? `Until ${f.when.format(new Date(end))}` : '';
      return li;
    }),
  );
}

async function show() {
  const p = places[selected];
  if (!p) return;
  drawn = null;
  $('title').textContent = label(p);
  $('chart').replaceChildren();
  $('days').replaceChildren();
  $('alerts').replaceChildren();
  if (p.error) return say(p.error);
  say('');
  const f = formats(p.info.timeZone);
  renderAlerts(p, f);
  if (!p.hourly) {
    try {
      const [hourly, week] = await Promise.all([
        get(p.info.hourly, 900),
        get(p.info.forecast, 900),
      ]);
      p.hourly = Array.isArray(hourly?.properties?.periods) ? hourly.properties.periods : [];
      p.week = Array.isArray(week?.properties?.periods) ? week.properties.periods : [];
    } catch (err) {
      if (places[selected] === p) say(explain(err));
      return;
    }
  }
  if (places[selected] !== p) return;
  const now = Date.now();
  const valid = p.hourly.filter(
    (h) => Number.isFinite(h.temperature) && Number.isFinite(Date.parse(h.startTime)),
  );
  const ahead = valid.filter((h) => !(Date.parse(h.endTime) <= now));
  const hours = (ahead.length >= 2 ? ahead : valid).slice(0, 48);
  $('title').textContent = `${label(p)} · next ${hours.length} hours`;
  drawn = () => drawChart(hours, f);
  drawn();
  const week = p.week.filter((w) => !(Date.parse(w.endTime) <= now));
  renderWeek(week.length > 0 ? week : p.week);
}

async function load() {
  const raw = Array.isArray(dash.props.places) ? dash.props.places : [];
  const parsed = raw.map(parsePlace);
  if (parsed.some((p) => p === null))
    dash.log(
      'skipped places that are not latitude,longitude:',
      raw.filter((_, i) => !parsed[i]),
    );
  const list = parsed.filter(Boolean).slice(0, 6);
  if (list.length === 0) {
    places = [];
    renderTabs();
    return say('Add a place as latitude,longitude, such as 40.7128,-74.0060.');
  }
  const tab = /** @type {any} */ (await dash.storage.get('tab').catch(() => undefined));
  selected = Number.isInteger(tab) && tab < list.length ? tab : 0;
  places = await Promise.all(
    list.map(async ({ lat, lon }) => {
      const p = { lat, lon };
      try {
        p.info = await point(lat, lon);
      } catch (err) {
        p.error = explain(err);
        return p;
      }
      try {
        const body = await get(`${API}/alerts/active?point=${lat},${lon}`, 300);
        p.alerts = (Array.isArray(body?.features) ? body.features : [])
          .map((f) => f?.properties)
          .filter((a) => a && typeof a === 'object');
      } catch (err) {
        dash.log('alerts failed:', explain(err));
      }
      return p;
    }),
  );
  renderTabs();
  await show();
}

dash.onResize(() => drawn?.());
dash.refresh(900, load);
dash.onProps(load);
