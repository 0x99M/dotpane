// The next forecast periods for a place in the US, from the National Weather Service (keyless).
// The forecast grid for the point is looked up once; the forecast refreshes every 15 minutes.
const API = 'https://api.weather.gov';
const $ = (id) => document.getElementById(id);
const msg = $('msg');

class Problem extends Error {}

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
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
  const saved = /** @type {any} */ (await dash.storage.get(key));
  if (saved && ours(saved.forecast)) return saved;
  const body = await get(`${API}/points/${lat},${lon}`, 3600);
  const p = body?.properties ?? {};
  const where = p.relativeLocation?.properties ?? {};
  const info = {
    forecast: ours(p.forecast),
    city: where.city ? String(where.city) : '',
    state: where.state ? String(where.state) : '',
  };
  if (!info.forecast) throw new Problem('The Weather Service has no forecast for this point.');
  await dash.storage.set(key, info);
  return info;
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function row(p) {
  const li = document.createElement('li');
  if (p.isDaytime === false) li.className = 'night';
  li.innerHTML =
    '<span class="name"></span><span class="temp"></span><span class="sky"></span><span class="pop"></span>';
  const [name, temp, sky, pop] = li.children;
  name.textContent = String(p.name ?? '');
  temp.textContent = Number.isFinite(p.temperature)
    ? `${p.temperature}°${p.temperatureUnit === 'C' ? 'C' : 'F'}`
    : '–';
  sky.textContent = String(p.shortForecast ?? '');
  const chance = p.probabilityOfPrecipitation?.value;
  if (Number.isFinite(chance) && chance >= 10) {
    pop.textContent = `${chance}% rain`;
    if (chance >= 30) pop.classList.add('wet');
  }
  return li;
}

async function load() {
  const lat = Number(dash.props.latitude);
  const lon = Number(dash.props.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return say('Set a latitude and longitude.');
  try {
    const info = await point(round4(lat), round4(lon));
    $('place').textContent = [info.city, info.state].filter(Boolean).join(', ') || 'US weather';
    const body = await get(info.forecast, 600);
    const all = Array.isArray(body?.properties?.periods) ? body.properties.periods : [];
    const now = Date.now();
    const ahead = all.filter((p) => !(Date.parse(p.endTime) <= now));
    $('periods').replaceChildren(...(ahead.length > 0 ? ahead : all).slice(0, 8).map(row));
    const updated = Date.parse(body?.properties?.updateTime ?? body?.properties?.generatedAt);
    $('updated').textContent = Number.isFinite(updated) ? `Updated ${ago(updated)}` : '';
    say(all.length === 0 ? 'The forecast is empty right now.' : '');
  } catch (err) {
    if (err instanceof Problem) say(err.message);
    else if (err?.code) say(`Could not reach the Weather Service (${err.code}).`);
    else {
      say('The Weather Service sent something unexpected.');
      dash.log('forecast failed:', String(err));
    }
  }
}

dash.refresh(900, load);
dash.onProps(load);
