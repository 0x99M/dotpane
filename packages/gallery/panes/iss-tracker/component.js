// Shows where the ISS is now. Once an hour it fetches the station's orbit (TLE) and every 5 s
// works out the position in the browser, so it calls out 24 times a day, not every few seconds.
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

function draw() {
  clearTimeout(timer);
  timer = setTimeout(draw, 5000);
  if (orbit === null) return;
  const now = Date.now();
  const here = where(orbit, now);
  const next = where(orbit, now + 1000);
  const miles = dash.props.units === 'Miles';
  const k = miles ? 0.621371 : 1;
  const unit = miles ? 'mi' : 'km';
  // Speed against the stars, as space agencies quote it.
  const speed = Math.hypot(...next.pos.map((v, i) => v - here.pos[i])) * 3600 * k;
  const iss = document.getElementById('iss');
  iss.setAttribute('cx', (here.lon + 180).toFixed(2));
  iss.setAttribute('cy', (90 - here.lat).toFixed(2));
  document.getElementById('foot').setAttribute('d', footprint(here.lat, here.lon, here.alt));
  const at = `${fmtDeg(here.lat, 'N', 'S')}, ${fmtDeg(here.lon, 'E', 'W')}`;
  document.getElementById('where').textContent = at;
  document.getElementById('map').setAttribute('aria-label', `World map: the ISS is over ${at}`);
  document.getElementById('alt').textContent = `${Math.round(here.alt * k)} ${unit}`;
  document.getElementById('speed').textContent =
    `${Math.round(speed).toLocaleString('en-US')} ${unit}/h`;
  document.getElementById('light').textContent = sunlit(here.pos, now) ? 'Sunlight' : 'Shadow';
  const days = (now - orbit.epoch) / 864e5;
  const when = new Date(orbit.epoch).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  document.getElementById('status').textContent =
    days > 4
      ? `Orbit data is ${Math.round(days)} days old, so the position may be off.`
      : `Worked out from orbit data of ${when} UTC.`;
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
