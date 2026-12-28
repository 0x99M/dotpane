// Where the Moon and the bright planets are in the sky of a place right now, worked out in the
// browser from JPL's approximate orbital elements and a short lunar series (no network), with
// the next rise or set of each. Recomputed every minute.
const RAD = Math.PI / 180;
// JPL "Approximate Positions of the Planets" (Standish), J2000 elements and rates per century,
// valid 1800-2050: a (AU), e, I, L, long. of perihelion, long. of node (degrees).
const ELEMENTS = {
  Mercury: [
    0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593, 0.00000037,
    0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081,
  ],
  Venus: [
    0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255, 0.0000039,
    -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418,
  ],
  Earth: [
    1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392,
    -0.01294668, 35999.37244981, 0.32327364, 0,
  ],
  Mars: [
    1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847,
    0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343,
  ],
  Jupiter: [
    5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607,
    -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106,
  ],
  Saturn: [
    9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.0012506,
    -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794,
  ],
  Uranus: [
    19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503, -0.00196176,
    -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589,
  ],
  Neptune: [
    30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291,
    0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664,
  ],
};
// Magnitude at 1 AU from Sun and Earth and phase-angle terms (degrees), after Meeus.
const MAG = {
  Mercury: (i) => -0.42 + 0.038 * i - 0.000273 * i * i + 0.000002 * i ** 3,
  Venus: (i) => -4.4 + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i ** 3,
  Mars: (i) => -1.52 + 0.016 * i,
  Jupiter: (i) => -9.4 + 0.005 * i,
  Saturn: () => -8.88,
  Uranus: () => -7.19,
  Neptune: () => -6.87,
};

const frac = (x) => x - Math.floor(x);
const julian = (ms) => ms / 864e5 + 2440587.5;

/** Heliocentric ecliptic position (AU) of a planet, ecliptic and equinox of date (roughly). */
function helio(name, T) {
  const el = ELEMENTS[name];
  const [a, e, I, L, peri, node] = el.slice(0, 6).map((v, k) => v + el[k + 6] * T);
  const w = (peri - node) * RAD;
  const M = (((((L - peri) % 360) + 540) % 360) - 180) * RAD;
  let E = M + e * Math.sin(M);
  for (let k = 0; k < 6; k += 1) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const [cO, sO, cI, sI, cw, sw] = [node * RAD, node * RAD, I * RAD, I * RAD, w, w].map((v, k) =>
    k % 2 ? Math.sin(v) : Math.cos(v),
  );
  const x = (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp;
  const y = (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp;
  const z = sw * sI * xp + cw * sI * yp;
  // Precession from J2000 to the date, as a turn about the ecliptic pole.
  const p = 1.3969713 * T * RAD;
  return [x * Math.cos(p) - y * Math.sin(p), x * Math.sin(p) + y * Math.cos(p), z];
}

/**
 * Ecliptic (of date) vector to right ascension and declination, both in radians.
 * @param {number[]} v
 * @param {number} T
 */
function equatorial(v, T) {
  const [x, y, z] = v;
  const eps = (23.43929111 - 0.0130042 * T) * RAD;
  const ye = y * Math.cos(eps) - z * Math.sin(eps);
  const ze = y * Math.sin(eps) + z * Math.cos(eps);
  return { ra: Math.atan2(ye, x), dec: Math.atan2(ze, Math.hypot(x, ye)) };
}

/** The Moon's geocentric ecliptic direction (Montenbruck & Pfleger's MiniMoon, about 1'). */
function moonVector(T) {
  const ARCS = 206264.806;
  const L0 = frac(0.606433 + 1336.855225 * T);
  const l = 2 * Math.PI * frac(0.374897 + 1325.55241 * T);
  const ls = 2 * Math.PI * frac(0.993133 + 99.997361 * T);
  const D = 2 * Math.PI * frac(0.827361 + 1236.853086 * T);
  const F = 2 * Math.PI * frac(0.259086 + 1342.227825 * T);
  const s = Math.sin;
  const dL =
    22640 * s(l) -
    4586 * s(l - 2 * D) +
    2370 * s(2 * D) +
    769 * s(2 * l) -
    668 * s(ls) -
    412 * s(2 * F) -
    212 * s(2 * l - 2 * D) -
    206 * s(l + ls - 2 * D) +
    192 * s(l + 2 * D) -
    165 * s(ls - 2 * D) -
    125 * s(D) -
    110 * s(l + ls) +
    148 * s(l - ls) -
    55 * s(2 * F - 2 * D);
  const S = F + (dL + 412 * s(2 * F) + 541 * s(ls)) / ARCS;
  const h = F - 2 * D;
  const N =
    -526 * s(h) +
    44 * s(l + h) -
    31 * s(-l + h) -
    23 * s(ls + h) +
    11 * s(-ls + h) -
    25 * s(-2 * l + F) +
    21 * s(-l + F);
  const lon = 2 * Math.PI * frac(L0 + dL / 1296e3);
  const lat = (18520 * s(S) + N) / ARCS;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

/** Altitude and azimuth (degrees, azimuth from north through east) for a place and time. */
function horizon(ra, dec, ms, lat, lon) {
  const d = julian(ms) - 2451545;
  const lst = (280.46061837 + 360.98564736629 * d + lon) * RAD;
  const H = lst - ra;
  const phi = lat * RAD;
  const alt = Math.asin(
    Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H),
  );
  const az = Math.atan2(
    -Math.cos(dec) * Math.sin(H),
    Math.sin(dec) * Math.cos(phi) - Math.cos(dec) * Math.sin(phi) * Math.cos(H),
  );
  return { alt: alt / RAD, az: (((az / RAD) % 360) + 360) % 360 };
}

/** Everything in the sky at one moment: the Sun, the Moon and the planets. */
function sky(ms, lat, lon, names) {
  const T = (julian(ms) - 2451545) / 36525;
  const earth = helio('Earth', T);
  const R = Math.hypot(...earth);
  const sunVec = earth.map((v) => -v);
  const sunEq = equatorial(sunVec, T);
  /** @type {any[]} */
  const out = [
    { name: 'Sun', ...sunEq, ...horizon(sunEq.ra, sunEq.dec, ms, lat, lon), mag: -26.7, dist: R },
  ];
  const mv = moonVector(T);
  const moonEq = equatorial(mv, T);
  const mh = horizon(moonEq.ra, moonEq.dec, ms, lat, lon);
  const cosEl = (mv[0] * sunVec[0] + mv[1] * sunVec[1] + mv[2] * sunVec[2]) / R;
  out.push({
    name: 'Moon',
    ...moonEq,
    alt: mh.alt - 0.95 * Math.cos(mh.alt * RAD),
    az: mh.az,
    lit: (1 - cosEl) / 2,
    waxing: Math.sin(Math.atan2(mv[1], mv[0]) - Math.atan2(sunVec[1], sunVec[0])) > 0,
    mag: NaN,
    dist: NaN,
  });
  for (const name of names) {
    const h = helio(name, T);
    const g = h.map((v, k) => v - earth[k]);
    const r = Math.hypot(...h);
    const delta = Math.hypot(...g);
    const i =
      Math.acos(Math.min(1, Math.max(-1, (r * r + delta * delta - R * R) / (2 * r * delta)))) / RAD;
    const eq = equatorial(g, T);
    out.push({
      name,
      ...eq,
      ...horizon(eq.ra, eq.dec, ms, lat, lon),
      mag: 5 * Math.log10(r * delta) + MAG[name](i),
      dist: delta,
    });
  }
  return out;
}

/** Times (ms) when a body next rises and sets within a day of `ms`, by 10-minute steps. */
function riseSet(name, ms, lat, lon, names) {
  const limit = name === 'Sun' ? -0.833 : name === 'Moon' ? 0.125 : -0.567;
  const altAt = (t) =>
    sky(t, lat, lon, names.includes(name) ? [name] : []).find((b) => b.name === name)?.alt ?? NaN;
  let prevT = ms;
  let prev = altAt(ms) - limit;
  const events = { rise: NaN, set: NaN, transit: NaN, top: -90 };
  for (let t = ms + 6e5; t <= ms + 864e5; t += 6e5) {
    const a = altAt(t) - limit;
    if (a + limit > events.top) {
      events.top = a + limit;
      events.transit = t;
    }
    if (prev < 0 && a >= 0 && !Number.isFinite(events.rise))
      events.rise = prevT + (6e5 * -prev) / (a - prev);
    if (prev >= 0 && a < 0 && !Number.isFinite(events.set))
      events.set = prevT + (6e5 * prev) / (prev - a);
    prev = a;
    prevT = t;
  }
  return events;
}

const NAMES = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'];
const COMPASS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);

function zone(tz) {
  const name = String(tz ?? '').trim();
  if (!name) return undefined;
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return name;
  } catch {
    return undefined;
  }
}

function settings(props) {
  const num = (v, lo, hi, d) =>
    Number.isFinite(Number(v)) && v !== '' && v !== null
      ? Math.min(hi, Math.max(lo, Number(v)))
      : d;
  return {
    place: String(props.place ?? '')
      .trim()
      .slice(0, 60),
    lat: num(props.latitude, -90, 90, 51.5074),
    lon: num(props.longitude, -180, 180, -0.1278),
    tz: zone(props.timeZone),
    hour12: props.hour12 === true,
  };
}

function clock(ms, s) {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: s.hour12,
    timeZone: s.tz,
  });
}

function when(ms, now, s) {
  const day = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: s.tz });
  return `${day(ms) === day(now) ? '' : 'tomorrow '}${clock(ms, s)}`;
}

const mag = (m) => `mag ${m < 0 ? '−' : ''}${Math.abs(m).toFixed(1)}`;

function render() {
  const s = settings(dash.props);
  const now = Date.now();
  $('place').textContent = s.place || `${s.lat.toFixed(2)}°, ${s.lon.toFixed(2)}°`;
  const bodies = sky(now, s.lat, s.lon, NAMES);
  const sun = bodies[0];
  const skyEl = $('sky');
  skyEl.textContent = sun.alt > -0.833 ? 'Daylight' : sun.alt > -18 ? 'Twilight' : 'Dark sky';
  skyEl.dataset.sky = sun.alt > -0.833 ? 'day' : 'night';
  const rows = bodies.slice(1).map((b) => {
    const ev = riseSet(b.name, now, s.lat, s.lon, NAMES);
    const up = b.alt > 0;
    let next;
    if (up) next = Number.isFinite(ev.set) ? `sets ${when(ev.set, now, s)}` : 'up all day';
    else
      next = Number.isFinite(ev.rise)
        ? `rises ${when(ev.rise, now, s)}`
        : 'stays below the horizon today';
    const look =
      b.name === 'Moon'
        ? `${Math.round(b.lit * 100)}% lit, ${b.waxing ? 'waxing' : 'waning'}`
        : mag(b.mag);
    return {
      b,
      up,
      next,
      look,
      order: up ? -b.alt : Number.isFinite(ev.rise) ? ev.rise : Infinity,
    };
  });
  rows.sort((x, y) => Number(y.up) - Number(x.up) || x.order - y.order);
  $('list').replaceChildren(
    ...rows.map(({ b, up, next, look }) => {
      const li = document.createElement('li');
      li.className = up ? 'up' : 'down';
      const dot = document.createElement('span');
      dot.className = 'dot';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = b.name;
      const where = document.createElement('span');
      where.className = 'where';
      where.textContent = up
        ? `${COMPASS[Math.round(b.az / 22.5) % 16]} · ${Math.round(b.alt)}° up`
        : 'Below horizon';
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${look} · ${next}`;
      li.append(dot, name, where, meta);
      return li;
    }),
  );
}

let timer;
function tick() {
  render();
  clearTimeout(timer);
  timer = setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
}

dash.onProps(() => render());
tick();
