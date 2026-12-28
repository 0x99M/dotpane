// Shows the ISS, its ground track and its next passes over a place. Once an hour it fetches the
// station's orbit (TLE); positions, tracks and passes are worked out in the browser from it.
const RE = 6378.137; // Earth's equatorial radius, km
const J2 = 0.00108262998905;
const XKE = 0.0743669161; // √(GM) in Earth radii^1.5 per minute
const DEG = Math.PI / 180;
const TLE_URL = 'https://api.wheretheiss.at/v1/satellites/25544/tles';

let orbit = null;
let timer = 0;

/** Mean elements from a two-line element set, with the secular J2 rates. Null if malformed. */
function parseTle(line1, line2) {
  if (typeof line1 !== 'string' || typeof line2 !== 'string') return null;
  if (!line1.startsWith('1 ') || !line2.startsWith('2 ') || line1.length < 63 || line2.length < 63)
    return null;
  const yy = Number(line1.slice(18, 20));
  const epoch =
    Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (Number(line1.slice(20, 32)) - 1) * 864e5;
  const ndot2 = Number(line1.slice(33, 43)); // half the first derivative, rev/day²
  const inc = Number(line2.slice(8, 16)) * DEG;
  const raan = Number(line2.slice(17, 25)) * DEG;
  const ecc = Number(`0.${line2.slice(26, 33).trim()}`);
  const argp = Number(line2.slice(34, 42)) * DEG;
  const m0 = Number(line2.slice(43, 51)) * DEG;
  const revs = Number(line2.slice(52, 63));
  if (![epoch, ndot2, inc, raan, ecc, argp, m0, revs].every(Number.isFinite)) return null;
  if (revs < 1 || revs > 20 || ecc >= 1) return null;
  // Undo the Kozai mean motion, as SGP4 does, to get the mean semi-major axis.
  const n0 = (revs * 2 * Math.PI) / 1440;
  const cosi = Math.cos(inc);
  const a1 = (XKE / n0) ** (2 / 3);
  const b = (0.75 * J2 * (3 * cosi * cosi - 1)) / (1 - ecc * ecc) ** 1.5;
  const d1 = b / (a1 * a1);
  const a0 = a1 * (1 - d1 / 3 - d1 * d1 - (134 / 81) * d1 ** 3);
  const d0 = b / (a0 * a0);
  const n = n0 / (1 + d0);
  const a = (a0 / (1 - d0)) * RE;
  const f = 1.5 * J2 * (RE / (a * (1 - ecc * ecc))) ** 2 * n;
  return {
    epoch,
    inc,
    ecc,
    a,
    n,
    raan,
    argp,
    m0,
    raanDot: -f * cosi,
    argpDot: 0.5 * f * (5 * cosi * cosi - 1),
    mDot: n + 0.5 * f * Math.sqrt(1 - ecc * ecc) * (3 * cosi * cosi - 1),
    ndot: (ndot2 * 2 * Math.PI) / (1440 * 1440),
  };
}

/** Earth's rotation angle (Greenwich mean sidereal time) in radians. */
function gmst(ms) {
  const d = ms / 864e5 + 2440587.5 - 2451545;
  return ((((280.46061837 + 360.98564736629 * d) % 360) + 360) % 360) * DEG;
}

/** Position in the inertial frame, km. */
function eci(el, ms) {
  const t = (ms - el.epoch) / 60000;
  const m = el.m0 + el.mDot * t + el.ndot * t * t;
  const raan = el.raan + el.raanDot * t;
  const u0 = el.argp + el.argpDot * t;
  const a = el.a * (el.n / Math.max(el.n * 0.5, el.n + 2 * el.ndot * t)) ** (2 / 3);
  let E = m;
  for (let i = 0; i < 8; i++) E -= (E - el.ecc * Math.sin(E) - m) / (1 - el.ecc * Math.cos(E));
  const x = a * (Math.cos(E) - el.ecc);
  const y = a * Math.sqrt(1 - el.ecc * el.ecc) * Math.sin(E);
  const u = Math.atan2(y, x) + u0;
  const r = Math.hypot(x, y);
  const [cu, su, co, so] = [Math.cos(u), Math.sin(u), Math.cos(raan), Math.sin(raan)];
  const [ci, si] = [Math.cos(el.inc), Math.sin(el.inc)];
  return [r * (co * cu - so * su * ci), r * (so * cu + co * su * ci), r * su * si];
}

/** Latitude and longitude (degrees) under the station, and its height (km). */
function where(el, ms) {
  const [x, y, z] = eci(el, ms);
  const r = Math.hypot(x, y, z);
  const lat = Math.atan(Math.tan(Math.asin(z / r)) / (1 - (0.00669438 * RE) / r)) / DEG;
  const lon = (((((Math.atan2(y, x) - gmst(ms)) / DEG + 180) % 360) + 360) % 360) - 180;
  return { lat, lon, alt: r - RE * (1 - Math.sin(lat * DEG) ** 2 / 298.257), pos: [x, y, z] };
}

/** Unit vector to the Sun in the inertial frame (low-precision almanac formula). */
function sun(ms) {
  const n = ms / 864e5 + 2440587.5 - 2451545;
  const g = (357.528 + 0.9856003 * n) * DEG;
  const l = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const e = (23.439 - 4e-7 * n) * DEG;
  return [Math.cos(l), Math.cos(e) * Math.sin(l), Math.sin(e) * Math.sin(l)];
}

function sunlit(pos, ms) {
  const s = sun(ms);
  const d = pos[0] * s[0] + pos[1] * s[1] + pos[2] * s[2];
  if (d > 0) return true;
  return Math.hypot(pos[0] - d * s[0], pos[1] - d * s[1], pos[2] - d * s[2]) > RE;
}

/** Outline of the area that sees the station above the horizon, around (lat, lon). */
function footprint(lat, lon, alt) {
  const rho = Math.acos(RE / (RE + alt));
  const [p1, l1] = [lat * DEG, lon * DEG];
  const points = [];
  for (let b = 0; b < 360; b += 10) {
    const br = b * DEG;
    const p2 = Math.asin(
      Math.sin(p1) * Math.cos(rho) + Math.cos(p1) * Math.sin(rho) * Math.cos(br),
    );
    const l2 =
      l1 +
      Math.atan2(
        Math.sin(br) * Math.sin(rho) * Math.cos(p1),
        Math.cos(rho) - Math.sin(p1) * Math.sin(p2),
      );
    points.push(`${(l2 / DEG + 180).toFixed(1)} ${(90 - p2 / DEG).toFixed(1)}`);
  }
  return `M${points.join('L')}Z`;
}

const fmtDeg = (v, pos, neg) => `${Math.abs(v).toFixed(1)}° ${v >= 0 ? pos : neg}`;
let passes = [];
let passesFor = '';

function observer() {
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    name: String(dash.props.placeName ?? '').trim() || 'your place',
    lat: Math.max(-90, Math.min(90, num(dash.props.latitude, 51.5074))),
    lon: Math.max(-180, Math.min(180, num(dash.props.longitude, -0.1278))),
    min: Math.max(0, Math.min(60, num(dash.props.minElevation, 10))),
  };
}

/** Elevation and azimuth (degrees) of the station from the observer, plus the local up vector. */
function look(el, obs, ms) {
  const pos = eci(el, ms);
  const th = gmst(ms) + obs.lon * DEG;
  const ph = obs.lat * DEG;
  const up = [Math.cos(ph) * Math.cos(th), Math.cos(ph) * Math.sin(th), Math.sin(ph)];
  const r = pos.map((v, i) => v - RE * up[i]);
  const range = Math.hypot(...r);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const east = [-Math.sin(th), Math.cos(th), 0];
  const north = [-Math.sin(ph) * Math.cos(th), -Math.sin(ph) * Math.sin(th), Math.cos(ph)];
  return {
    el: Math.asin(dot(r, up) / range) / DEG,
    az: (Math.atan2(dot(r, east), dot(r, north)) / DEG + 360) % 360,
    up,
    pos,
  };
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (az) => COMPASS[Math.round(az / 45) % 8];

/** Passes above obs.min degrees in the next 48 hours, stepping 30 seconds. */
function findPasses(el, obs, from) {
  /** @type {any[]} */
  const out = [];
  const cross = (a, b) => a.t + ((b.t - a.t) * (obs.min - a.el)) / (b.el - a.el);
  /** @type {any} */
  let cur = null;
  let prev = null;
  for (let t = from; t <= from + 48 * 36e5 && out.length < 12; t += 30000) {
    const l = look(el, obs, t);
    if (l.el >= obs.min) {
      cur ??= { start: prev ? cross(prev, { t, el: l.el }) : t, az0: l.az, max: -90, maxT: t };
      if (l.el > cur.max) Object.assign(cur, { max: l.el, maxT: t, up: l.up, pos: l.pos });
      cur.az1 = l.az;
    } else if (cur !== null && prev !== null) {
      cur.end = cross(prev, { t, el: l.el });
      const s = sun(cur.maxT);
      const sunEl = Math.asin(cur.up[0] * s[0] + cur.up[1] * s[1] + cur.up[2] * s[2]) / DEG;
      cur.dark = sunEl < -6;
      cur.lit = sunlit(cur.pos, cur.maxT);
      out.push(cur);
      cur = null;
    }
    prev = { t, el: l.el };
  }
  return out;
}

/** An SVG path of the ground track between two times, broken where it crosses the date line. */
function track(from, to) {
  let d = '';
  let last = null;
  for (let t = from; t <= to; t += 30000) {
    const p = where(orbit, t);
    const x = p.lon + 180;
    const y = 90 - p.lat;
    d += `${last === null || Math.abs(x - last) > 180 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    last = x;
  }
  return d;
}

function until(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

const clock = (ms) =>
  new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const weekday = (ms) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short' });
const day = (ms) =>
  new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

function drawPasses(obs, now) {
  const key = `${obs.lat},${obs.lon},${obs.min},${orbit.epoch}`;
  if (key !== passesFor || passes.length === 0 || passes[0].end < now) {
    passes = findPasses(orbit, obs, now);
    passesFor = key;
    const list = document.getElementById('passes');
    list.replaceChildren(
      ...passes.map((p) => {
        const li = document.createElement('li');
        li.innerHTML =
          '<span class="when"></span><span class="seen"></span><span class="how"></span>';
        const [when, seen, how] = /** @type {HTMLElement[]} */ ([...li.children]);
        when.textContent = `${weekday(p.start)} ${clock(p.start)}–${clock(p.end)}`;
        when.title = day(p.start);
        const visible = p.dark && p.lit;
        seen.textContent = visible ? 'May be visible' : p.dark ? 'In shadow' : 'Daylight';
        seen.classList.toggle('no', !visible);
        how.textContent = `Up to ${Math.round(p.max)}° · ${compass(p.az0)} → ${compass(p.az1)} · ${Math.max(1, Math.round((p.end - p.start) / 60000))} min`;
        return li;
      }),
    );
  }
  const label = document.getElementById('next-label');
  const big = document.getElementById('next-in');
  const detail = document.getElementById('next-detail');
  label.textContent = `Next pass over ${obs.name}`;
  const next = passes.find((p) => p.end > now);
  if (next === undefined) {
    big.textContent = 'None in 48 h';
    detail.textContent = `Nothing climbs above ${obs.min}° from here.`;
  } else if (next.start <= now) {
    big.textContent = 'Overhead now';
    detail.textContent = `Up to ${Math.round(next.max)}°, until ${clock(next.end)}`;
  } else {
    big.textContent = `in ${until(next.start - now)}`;
    detail.textContent = `${day(next.start)}, ${clock(next.start)} · up to ${Math.round(next.max)}°`;
  }
}

function draw() {
  clearTimeout(timer);
  timer = setTimeout(draw, 5000);
  if (orbit === null) return;
  const now = Date.now();
  const obs = observer();
  const here = where(orbit, now);
  const next = where(orbit, now + 1000);
  const miles = dash.props.units === 'Miles';
  const k = miles ? 0.621371 : 1;
  const unit = miles ? 'mi' : 'km';
  const speed = Math.hypot(...next.pos.map((v, i) => v - here.pos[i])) * 3600 * k;
  const period = (2 * Math.PI) / orbit.mDot; // minutes
  document.getElementById('iss').setAttribute('cx', (here.lon + 180).toFixed(2));
  document.getElementById('iss').setAttribute('cy', (90 - here.lat).toFixed(2));
  document.getElementById('home').setAttribute('cx', (obs.lon + 180).toFixed(2));
  document.getElementById('home').setAttribute('cy', (90 - obs.lat).toFixed(2));
  document.getElementById('foot').setAttribute('d', footprint(here.lat, here.lon, here.alt));
  document.getElementById('ahead').setAttribute('d', track(now, now + period * 60000));
  document.getElementById('past').setAttribute('d', track(now - period * 30000, now));
  const at = `${fmtDeg(here.lat, 'N', 'S')}, ${fmtDeg(here.lon, 'E', 'W')}`;
  document.getElementById('where').textContent = at;
  document
    .getElementById('map')
    .setAttribute('aria-label', `World map: the ISS is over ${at}; the line is its next orbit`);
  document.getElementById('alt').textContent = `${Math.round(here.alt * k)} ${unit}`;
  document.getElementById('speed').textContent =
    `${Math.round(speed).toLocaleString('en-US')} ${unit}/h`;
  document.getElementById('light').textContent = sunlit(here.pos, now) ? 'Sunlight' : 'Shadow';
  document.getElementById('period').textContent = `${period.toFixed(1)} min`;
  drawPasses(obs, now);
  const days = (now - orbit.epoch) / 864e5;
  document.getElementById('status').textContent =
    days > 4
      ? `Orbit data is ${Math.round(days)} days old, so times may be off.`
      : 'Your time zone · worked out from the latest orbit data';
}

async function load() {
  const status = document.getElementById('status');
  try {
    const res = await dash.fetch(TLE_URL, { cache: 3600 });
    if (res.ok) {
      /** @type {any} */
      const body = await res.json();
      const el = parseTle(body?.line1, body?.line2);
      if (el !== null) {
        orbit = el;
        await dash.storage.set('tle', { line1: body.line1, line2: body.line2 });
      }
    } else if (orbit === null) {
      status.textContent = `The ISS API answered ${res.status}. Trying again in an hour.`;
    }
  } catch (err) {
    dash.log('TLE call failed:', err?.code ?? err);
  }
  if (orbit === null) {
    // Fall back to the last orbit we saw.
    /** @type {any} */
    const saved = await dash.storage.get('tle').catch(() => undefined);
    orbit = parseTle(saved?.line1, saved?.line2);
    if (orbit === null) status.textContent = 'Could not load the ISS orbit yet.';
  }
  draw();
}

dash.refresh(3600, load);
dash.onProps(draw);
