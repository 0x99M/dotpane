// Weather for several places from OpenWeatherMap with your own key: a tab per place, the current
// weather of the open tab, and a five-day, three-hour forecast drawn as a chart and a row per day.
const BASE = 'https://api.openweathermap.org';
const KEY = 'appid={{secrets.OPENWEATHER_API_KEY}}';
const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const msg = $('msg');

class Problem extends Error {}

let places = []; // { city, place?, forecast?, now?, error? }
let selected = 0;
let units = 'metric';

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
}

function explain(err) {
  if (err instanceof Problem) return err.message;
  if (err?.code) return `Could not reach OpenWeather (${err.code}).`;
  dash.log('weather failed:', String(err));
  return 'OpenWeather sent something unexpected.';
}

/** @returns {Promise<any>} */
async function call(path, cache) {
  const res = await dash.fetch(`${BASE}${path}&${KEY}`, { cache });
  if (res.status === 401) throw new Problem('OpenWeather answered 401 — check the API key.');
  if (res.status === 429) throw new Problem('OpenWeather answered 429 — too many calls.');
  if (!res.ok) throw new Problem(`OpenWeather answered ${res.status}.`);
  return res.json();
}

// The coordinates of a city are looked up once and kept in pane storage.
async function geocode(city) {
  const key = `geo:${city.toLowerCase().slice(0, 100)}`;
  const saved = /** @type {any} */ (await dash.storage.get(key).catch(() => undefined));
  if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lon)) return saved;
  const hits = await call(`/geo/1.0/direct?q=${encodeURIComponent(city)}&limit=1`, 3600);
  const hit = Array.isArray(hits) ? hits[0] : undefined;
  if (!hit || !Number.isFinite(hit.lat) || !Number.isFinite(hit.lon))
    throw new Problem(`OpenWeather does not know a place called "${city}".`);
  const place = {
    name: String(hit.local_names?.en ?? hit.name ?? city),
    country: String(hit.country ?? ''),
    lat: hit.lat,
    lon: hit.lon,
  };
  await dash.storage.set(key, place);
  return place;
}

const at = (p) => `?lat=${p.lat}&lon=${p.lon}&units=${units}`;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const deg = (v) => (num(v) === null ? '–' : `${Math.round(v)}°`);
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
// Times at a place: OpenWeather gives unix seconds and the place's offset from UTC in seconds.
const shifted = (unix, offset) => new Date((unix + offset) * 1000);
const dayKey = (unix, offset) => shifted(unix, offset).toISOString().slice(0, 10);
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const iconUrl = (icon) =>
  /^\d\d[dn]$/.test(String(icon)) ? `https://openweathermap.org/img/wn/${icon}@2x.png` : '';

function wind(w) {
  if (num(w?.speed) === null) return '–';
  const text =
    units === 'imperial' ? `${Math.round(w.speed)} mph` : `${Math.round(w.speed * 3.6)} km/h`;
  return num(w.deg) === null ? text : `${text} ${COMPASS[Math.round(w.deg / 45) % 8]}`;
}

function el(name, attrs = {}, text) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderTabs() {
  $('tabs').replaceChildren(
    ...places.map((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(i === selected));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = p.place?.name ?? p.city;
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = p.error ? '!' : deg(p.forecast?.list?.[0]?.main?.temp);
      b.append(name, t);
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

function renderNow(p) {
  const now = p.now;
  const sky = now?.weather?.[0];
  const temp = num(now?.main?.temp);
  $('temp').textContent =
    temp === null ? '--' : `${Math.round(temp)}${units === 'imperial' ? '°F' : '°C'}`;
  $('desc').textContent = sky?.description ? String(sky.description) : '';
  const icon = /** @type {HTMLImageElement} */ ($('icon'));
  icon.hidden = !iconUrl(sky?.icon);
  if (!icon.hidden) {
    icon.src = iconUrl(sky.icon);
    icon.alt = String(sky.description ?? '');
  }
  $('feels').textContent = deg(now?.main?.feels_like);
  $('humidity').textContent = num(now?.main?.humidity) === null ? '–' : `${now.main.humidity}%`;
  $('wind').textContent = wind(now?.wind);
  const offset = num(now?.timezone) ?? num(p.forecast?.city?.timezone) ?? 0;
  $('asof').textContent = shifted(Math.floor(Date.now() / 1000), offset)
    .toISOString()
    .slice(11, 16);
}

function drawChart(list, offset) {
  const svg = $('chart');
  const W = svg.clientWidth > 100 ? svg.clientWidth : 520;
  const H = svg.clientHeight > 50 ? svg.clientHeight : 150;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.replaceChildren();
  const steps = list.filter((s) => num(s.main?.temp) !== null && num(s.dt) !== null);
  if (steps.length < 2) return;
  const temps = steps.map((s) => s.main.temp);
  const hi = Math.max(...temps);
  const lo = Math.min(...temps);
  const top = 36;
  const bottom = H - 16;
  const step = W / steps.length;
  const x = (i) => (i + 0.5) * step;
  const y = (t) => top + ((hi - t) / (hi - lo || 1)) * (bottom - top);
  // Rain chance as pale bars from the bottom, up to 60% of the height for a sure thing.
  steps.forEach((s, i) => {
    const pop = Math.min(Math.max(num(s.pop) ?? 0, 0), 1);
    if (pop > 0) {
      const h = pop * (H - 14) * 0.6;
      svg.append(
        el('rect', { class: 'rain', x: i * step + 1, y: H - h, width: step - 2, height: h }),
      );
    }
  });
  // A thin line where each day starts at the place, and the day's name if it has room.
  const starts = steps
    .map((s, i) => i)
    .filter((i) => i === 0 || dayKey(steps[i].dt, offset) !== dayKey(steps[i - 1].dt, offset));
  starts.forEach((i, n) => {
    if (i > 0) svg.append(el('line', { class: 'split', x1: i * step, x2: i * step, y1: 0, y2: H }));
    const room = ((starts[n + 1] ?? steps.length) - i) * step;
    if (room > 30)
      svg.append(
        el(
          'text',
          { class: 'label', x: i * step + 4, y: 11 },
          weekday.format(shifted(steps[i].dt, offset)),
        ),
      );
  });
  svg.append(
    el('polyline', {
      class: 'temp',
      points: steps.map((s, i) => `${x(i)},${y(s.main.temp)}`).join(' '),
    }),
  );
  for (const [t, dy] of [
    [hi, -7],
    [lo, 15],
  ]) {
    const i = temps.indexOf(t);
    svg.append(el('circle', { class: 'dot', cx: x(i), cy: y(t), r: 3.5 }));
    const anchor = x(i) < 20 ? 'start' : x(i) > W - 20 ? 'end' : 'middle';
    svg.append(
      el('text', { class: 'value', x: x(i), y: y(t) + dy, 'text-anchor': anchor }, deg(t)),
    );
  }
  const maxPop = Math.max(...steps.map((s) => num(s.pop) ?? 0));
  svg.setAttribute(
    'aria-label',
    `Forecast for five days: between ${deg(lo)} and ${deg(hi)}, rain chance up to ${Math.round(maxPop * 100)}%`,
  );
}

function renderDays(list, offset) {
  const days = new Map();
  for (const s of list) {
    if (num(s.dt) === null || num(s.main?.temp) === null) continue;
    const key = dayKey(s.dt, offset);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(s);
  }
  $('days').replaceChildren(
    ...[...days.values()].slice(0, 5).map((steps) => {
      const temps = steps.map((s) => s.main.temp);
      // The condition shown for a day is the one nearest 1 pm there.
      const noon = steps.reduce((a, b) =>
        Math.abs(shifted(b.dt, offset).getUTCHours() - 13) <
        Math.abs(shifted(a.dt, offset).getUTCHours() - 13)
          ? b
          : a,
      );
      const sky = noon.weather?.[0];
      const pop = Math.max(...steps.map((s) => num(s.pop) ?? 0));
      const li = document.createElement('li');
      const day = document.createElement('span');
      day.className = 'day';
      day.textContent = weekday.format(shifted(steps[0].dt, offset));
      li.append(day);
      if (iconUrl(sky?.icon)) {
        const img = document.createElement('img');
        img.src = iconUrl(sky.icon);
        img.alt = String(sky.description ?? '');
        li.append(img);
      }
      const hl = document.createElement('span');
      hl.className = 'hl';
      hl.textContent = `${deg(Math.max(...temps))} / ${deg(Math.min(...temps))}`;
      const rain = document.createElement('span');
      rain.className = 'pop';
      rain.textContent = `Rain ${Math.round(pop * 100)}%`;
      const text = document.createElement('span');
      text.className = 'sky';
      text.textContent = sky?.main ? String(sky.main) : '';
      li.append(hl, rain, text);
      return li;
    }),
  );
}

let drawn = null;

async function show() {
  const p = places[selected];
  if (!p) return;
  if (p.error) {
    say(p.error);
    return;
  }
  say('');
  if (!p.now) {
    try {
      p.now = await call(`/data/2.5/weather${at(p.place)}`, 300);
    } catch (err) {
      say(explain(err));
    }
  }
  if (places[selected] !== p) return;
  renderNow(p);
  const list = Array.isArray(p.forecast?.list) ? p.forecast.list : [];
  const offset = num(p.forecast?.city?.timezone) ?? 0;
  drawn = () => drawChart(list, offset);
  drawn();
  renderDays(list, offset);
}

async function load() {
  units = dash.props.units === 'imperial' ? 'imperial' : 'metric';
  const raw = Array.isArray(dash.props.places) ? dash.props.places : [];
  const cities = raw
    .map((c) => String(c).trim())
    .filter(Boolean)
    .slice(0, 8);
  if (cities.length === 0) cities.push('London');
  const tab = /** @type {any} */ (await dash.storage.get('tab').catch(() => undefined));
  selected = Number.isInteger(tab) && tab < cities.length ? tab : 0;
  places = await Promise.all(
    cities.map(async (city) => {
      try {
        const place = await geocode(city);
        const forecast = await call(`/data/2.5/forecast${at(place)}`, 600);
        return { city, place, forecast };
      } catch (err) {
        return { city, error: explain(err) };
      }
    }),
  );
  renderTabs();
  await show();
}

dash.onResize(() => drawn?.());
dash.refresh(900, load);
dash.onProps(load);
