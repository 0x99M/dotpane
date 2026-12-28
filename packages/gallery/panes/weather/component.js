// Current weather and today's high and low for a city, from OpenWeatherMap with your own key.
// The city is geocoded once and kept in storage; the weather refreshes every 10 minutes.
const BASE = 'https://api.openweathermap.org';
const KEY = 'appid={{secrets.OPENWEATHER_API_KEY}}';
const $ = (id) => document.getElementById(id);
const msg = $('msg');

class Problem extends Error {}

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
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
  const saved = /** @type {any} */ (await dash.storage.get(key));
  if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lon)) return saved;
  const hits = await call(`/geo/1.0/direct?q=${encodeURIComponent(city)}&limit=1`, 3600);
  const hit = Array.isArray(hits) ? hits[0] : undefined;
  if (!hit || !Number.isFinite(hit.lat) || !Number.isFinite(hit.lon))
    throw new Problem(`OpenWeather does not know a city called "${city}".`);
  const place = {
    name: String(hit.local_names?.en ?? hit.name ?? city),
    country: String(hit.country ?? ''),
    lat: hit.lat,
    lon: hit.lon,
  };
  await dash.storage.set(key, place);
  return place;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const deg = (v) => (num(v) === null ? '–' : `${Math.round(v)}°`);
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (d) => (num(d) === null ? '' : ` ${COMPASS[Math.round(d / 45) % 8]}`);
// The local date at a place, from a unix time and the place's offset from UTC in seconds.
const localDate = (unix, offset) => new Date((unix + offset) * 1000).toISOString().slice(0, 10);

function wind(speed, direction, units) {
  if (num(speed) === null) return '–';
  const text =
    units === 'imperial' ? `${Math.round(speed)} mph` : `${Math.round(speed * 3.6)} km/h`;
  return text + compass(direction);
}

async function load() {
  const city = String(dash.props.city ?? '').trim() || 'London';
  const units = dash.props.units === 'imperial' ? 'imperial' : 'metric';
  const unit = units === 'imperial' ? '°F' : '°C';
  try {
    const place = await geocode(city);
    $('place').textContent = place.country ? `${place.name}, ${place.country}` : place.name;
    const at = `?lat=${place.lat}&lon=${place.lon}&units=${units}`;
    const [now, forecast] = await Promise.all([
      call(`/data/2.5/weather${at}`, 300),
      call(`/data/2.5/forecast${at}&cnt=8`, 300),
    ]);

    const sky = now.weather?.[0];
    const temp = num(now.main?.temp);
    $('temp').textContent = temp === null ? '--' : `${Math.round(temp)}${unit}`;
    $('desc').textContent = sky?.description ? String(sky.description) : '';
    const icon = /** @type {HTMLImageElement} */ ($('icon'));
    if (sky && /^\d\d[dn]$/.test(String(sky.icon))) {
      icon.src = `https://openweathermap.org/img/wn/${sky.icon}@2x.png`;
      icon.alt = String(sky.description ?? '');
      icon.hidden = false;
    } else icon.hidden = true;
    $('feels').textContent = deg(now.main?.feels_like);
    $('humidity').textContent = num(now.main?.humidity) === null ? '–' : `${now.main.humidity}%`;
    $('wind').textContent = wind(now.wind?.speed, now.wind?.deg, units);

    // Today's high and low: the current temperature and the forecast steps that fall today at
    // the place. Late in the evening there are none left, so the next 24 hours stand in.
    const offset = num(forecast.city?.timezone) ?? num(now.timezone) ?? 0;
    const list = Array.isArray(forecast.list) ? forecast.list : [];
    const today = localDate(Math.floor(Date.now() / 1000), offset);
    let steps = list.filter((s) => num(s.dt) !== null && localDate(s.dt, offset) === today);
    $('rangeLabel').textContent = steps.length > 0 ? 'High / low today' : 'High / low, 24 h';
    if (steps.length === 0) steps = list;
    const temps = [temp, ...steps.map((s) => num(s.main?.temp))].filter((t) => t !== null);
    $('range').textContent =
      temps.length > 0 ? `${deg(Math.max(...temps))} / ${deg(Math.min(...temps))}` : '–';

    if (num(now.dt) !== null) {
      const time = new Date((now.dt + offset) * 1000).toISOString().slice(11, 16);
      $('asof').textContent = `as of ${time}`;
    }
    say('');
  } catch (err) {
    if (err instanceof Problem) say(err.message);
    else if (err?.code) say(`Could not reach OpenWeather (${err.code}).`);
    else {
      say('OpenWeather sent something unexpected.');
      dash.log('weather failed:', String(err));
    }
  }
}

dash.refresh(600, load);
dash.onProps(load);
