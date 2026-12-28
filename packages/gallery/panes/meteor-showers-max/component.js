// A year calendar of the major meteor showers (IMO list), worked out in the browser with no
// network: peaks from the Sun's ecliptic longitude, the Moon's lit fraction for every day, and
// for the chosen shower the radiant's height and the best dark moment at the place in settings.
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

// The major annual showers, from the International Meteor Organization's working list: activity
// (month, day), peak as the Sun's ecliptic longitude, ZHR, radiant RA/Dec (degrees), speed (km/s).
const SHOWERS = [
  {
    name: 'Quadrantids',
    from: [12, 28],
    to: [1, 12],
    peak: 283.15,
    zhr: 80,
    ra: 230,
    dec: 49,
    v: 41,
    parent: '2003 EH1',
    con: 'Boötes',
  },
  {
    name: 'Lyrids',
    from: [4, 14],
    to: [4, 30],
    peak: 32.32,
    zhr: 18,
    ra: 271,
    dec: 34,
    v: 49,
    parent: 'Comet Thatcher',
    con: 'Lyra',
  },
  {
    name: 'Eta Aquariids',
    from: [4, 19],
    to: [5, 28],
    peak: 45.5,
    zhr: 50,
    ra: 338,
    dec: -1,
    v: 66,
    parent: 'Comet Halley',
    con: 'Aquarius',
  },
  {
    name: 'Southern Delta Aquariids',
    from: [7, 12],
    to: [8, 23],
    peak: 127,
    zhr: 25,
    ra: 340,
    dec: -16,
    v: 41,
    parent: 'Comet 96P/Machholz',
    con: 'Aquarius',
  },
  {
    name: 'Alpha Capricornids',
    from: [7, 3],
    to: [8, 15],
    peak: 127,
    zhr: 5,
    ra: 307,
    dec: -10,
    v: 23,
    parent: 'Comet 169P/NEAT',
    con: 'Capricornus',
  },
  {
    name: 'Perseids',
    from: [7, 17],
    to: [8, 24],
    peak: 140,
    zhr: 100,
    ra: 48,
    dec: 58,
    v: 59,
    parent: 'Comet Swift–Tuttle',
    con: 'Perseus',
  },
  {
    name: 'Draconids',
    from: [10, 6],
    to: [10, 10],
    peak: 195.4,
    zhr: 10,
    ra: 262,
    dec: 54,
    v: 20,
    parent: 'Comet Giacobini–Zinner',
    con: 'Draco',
  },
  {
    name: 'Orionids',
    from: [10, 2],
    to: [11, 7],
    peak: 208,
    zhr: 20,
    ra: 95,
    dec: 16,
    v: 66,
    parent: 'Comet Halley',
    con: 'Orion',
  },
  {
    name: 'Southern Taurids',
    from: [9, 10],
    to: [11, 20],
    peak: 197,
    zhr: 5,
    ra: 32,
    dec: 9,
    v: 27,
    parent: 'Comet Encke',
    con: 'Taurus',
  },
  {
    name: 'Northern Taurids',
    from: [10, 20],
    to: [12, 10],
    peak: 230,
    zhr: 5,
    ra: 58,
    dec: 22,
    v: 29,
    parent: 'Comet Encke',
    con: 'Taurus',
  },
  {
    name: 'Leonids',
    from: [11, 6],
    to: [11, 30],
    peak: 235.27,
    zhr: 15,
    ra: 152,
    dec: 22,
    v: 71,
    parent: 'Comet Tempel–Tuttle',
    con: 'Leo',
  },
  {
    name: 'Geminids',
    from: [12, 4],
    to: [12, 20],
    peak: 262.2,
    zhr: 150,
    ra: 112,
    dec: 33,
    v: 35,
    parent: 'Asteroid 3200 Phaethon',
    con: 'Gemini',
  },
  {
    name: 'Ursids',
    from: [12, 17],
    to: [12, 26],
    peak: 270.7,
    zhr: 10,
    ra: 217,
    dec: 76,
    v: 33,
    parent: 'Comet Tuttle',
    con: 'Ursa Minor',
  },
];

/** The Sun's ecliptic longitude (degrees, equinox of date) at a moment. */
function sunLongitude(ms) {
  const e = helio('Earth', (julian(ms) - 2451545) / 36525);
  return (((Math.atan2(-e[1], -e[0]) / RAD) % 360) + 360) % 360;
}

/** The moment in a calendar year when the Sun reaches a given ecliptic longitude. */
function peakIn(year, lambda) {
  let ms = Date.UTC(year, 0, 1) + (((((lambda - 280) % 360) + 360) % 360) / 360) * 365.2422 * 864e5;
  for (let k = 0; k < 4; k += 1)
    ms += ((((lambda - sunLongitude(ms) + 540) % 360) - 180) / 0.98565) * 864e5;
  return ms;
}

/** Fraction of the Moon's disc that is lit at a moment, and whether it is waxing. */
function moonLight(ms) {
  const T = (julian(ms) - 2451545) / 36525;
  const e = helio('Earth', T);
  const m = moonVector(T);
  const R = Math.hypot(...e);
  const cosEl = -(m[0] * e[0] + m[1] * e[1] + m[2] * e[2]) / R;
  return {
    lit: (1 - cosEl) / 2,
    waxing: Math.sin(Math.atan2(m[1], m[0]) - Math.atan2(-e[1], -e[0])) > 0,
  };
}

const SVG = 'http://www.w3.org/2000/svg';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
let year = new Date().getFullYear();
let pick = '';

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

function svg(name, attrs = {}, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = String(text);
  return e;
}

/** The showers of one calendar year with peak and activity moments. */
function showersOf(y) {
  return SHOWERS.map((s) => {
    const peakMs = peakIn(y, s.peak);
    const start = Date.UTC(y, s.from[0] - 1, s.from[1]);
    const end = Date.UTC(y, s.to[0] - 1, s.to[1], 23, 59);
    return { ...s, peakMs, start, end, wraps: start > end };
  }).sort((a, b) => a.peakMs - b.peakMs);
}

/** The best moment of the peak night: darkness, the radiant high, the Moon low. */
function bestTime(s, set) {
  let best = null;
  for (let t = s.peakMs - 12 * 36e5; t <= s.peakMs + 12 * 36e5; t += 15 * 6e4) {
    const [sun, moon] = sky(t, set.lat, set.lon, []);
    if (sun.alt > -12) continue;
    const rad = horizon(s.ra * RAD, s.dec * RAD, t, set.lat, set.lon).alt;
    if (rad <= 0) continue;
    const moonCost = moon.alt > 0 ? moonLight(t).lit * 0.6 : 0;
    const score = Math.sin(rad * RAD) * (1 - moonCost);
    if (!best || score > best.score) best = { t, rad, moonUp: moon.alt > 0, score };
  }
  return best;
}

function draw(list, set) {
  const W = Math.round(chart.clientWidth) || 560;
  const left = Math.min(150, Math.round(W * 0.28));
  const rowH = 16;
  const top = 30;
  const H = top + list.length * rowH + 16;
  const y0 = Date.UTC(year, 0, 1);
  const days = (Date.UTC(year + 1, 0, 1) - y0) / 864e5;
  const x = (ms) => left + ((W - left - 4) * (ms - y0)) / (days * 864e5);
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  chart.style.height = `${H}px`;
  const parts = [];
  // Moon band: how much of the Moon is lit each day at midnight UTC.
  for (let d = 0; d < days; d += 1) {
    const lit = moonLight(y0 + d * 864e5 + 432e5).lit;
    parts.push(
      svg('rect', {
        x: x(y0 + d * 864e5),
        y: 4 + 12 * (1 - lit),
        width: Math.max(1, (W - left - 4) / days),
        height: 12 * lit,
        fill: '#9aa1ab',
      }),
    );
  }
  parts.push(svg('text', { x: 0, y: 14, class: 'lab' }, 'Moonlight'));
  for (let m = 0; m < 12; m += 1) {
    const mx = x(Date.UTC(year, m, 1));
    parts.push(
      svg('line', { x1: mx, x2: mx, y1: top - 8, y2: H - 14, class: 'grid' }),
      svg(
        'text',
        { x: mx + 2, y: H - 3, class: 'axis' },
        new Date(Date.UTC(year, m, 1)).toLocaleDateString([], { month: 'short', timeZone: 'UTC' }),
      ),
    );
  }
  list.forEach((s, i) => {
    const y = top + i * rowH;
    const g = svg('g', {
      class: `row${s.name === pick ? ' pick' : ''}`,
      tabindex: 0,
      role: 'button',
    });
    g.append(svg('text', { x: 0, y: y + 11, class: 'name' }, s.name));
    const spans = s.wraps
      ? [
          [y0, s.end],
          [s.start, y0 + days * 864e5],
        ]
      : [[s.start, s.end]];
    for (const [a, b] of spans)
      g.append(
        svg('rect', {
          x: x(a),
          y: y + 3,
          width: Math.max(2, x(b) - x(a)),
          height: rowH - 6,
          rx: 3,
          class: 'bar',
        }),
      );
    const px = x(s.peakMs);
    g.append(
      svg('path', { d: `M${px},${y + 1} l5,7 l-5,7 l-5,-7 z`, class: 'peak' }),
      svg(
        'title',
        {},
        `${s.name}: peak ${new Date(s.peakMs).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: set.tz })}, up to ${s.zhr} an hour`,
      ),
    );
    const choose = () => {
      pick = s.name;
      render();
    };
    g.addEventListener('click', choose);
    g.addEventListener('keydown', (e) => {
      if (/** @type {KeyboardEvent} */ (e).key === 'Enter') choose();
    });
    parts.push(g);
  });
  const now = Date.now();
  if (now >= y0 && now < y0 + days * 864e5)
    parts.push(svg('line', { x1: x(now), x2: x(now), y1: 2, y2: H - 14, class: 'today' }));
  chart.setAttribute(
    'aria-label',
    `Meteor showers of ${year}: activity bars and peaks, with the Moon's brightness through the year.`,
  );
  chart.replaceChildren(...parts);
}

function detail(s, set) {
  const fmt = (ms, opts) =>
    new Date(ms).toLocaleString([], { ...opts, timeZone: set.tz, hour12: set.hour12 });
  const day = { day: 'numeric', month: 'short' };
  $('d-name').textContent = s.name;
  $('d-peak').textContent =
    `Peak ${fmt(s.peakMs, { weekday: 'short', ...day, hour: '2-digit', minute: '2-digit' })} · active ${fmt(s.wraps ? s.start - 365 * 864e5 : s.start, day)} to ${fmt(s.end, day)}`;
  const l = moonLight(s.peakMs);
  const highest = 90 - Math.abs(set.lat - s.dec);
  const best = bestTime(s, set);
  const facts = [
    ['Best rate', `up to ${s.zhr} an hour (ZHR)`],
    ['Speed', `${s.v} km/s, ${s.v > 55 ? 'fast' : s.v < 30 ? 'slow' : 'medium'}`],
    ['Radiant', `${s.con}, RA ${Math.round(s.ra)}°, Dec ${s.dec > 0 ? '+' : ''}${s.dec}°`],
    ['From', s.parent],
    ['Moon at peak', `${Math.round(l.lit * 100)}% lit, ${l.waxing ? 'waxing' : 'waning'}`],
    ['Radiant here', highest > 0 ? `up to ${Math.round(highest)}° high` : 'never rises here'],
    [
      'Best time',
      best
        ? `${fmt(best.t, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}, radiant ${Math.round(best.rad)}° up, Moon ${best.moonUp ? 'up' : 'down'}`
        : 'no dark hours with the radiant up',
    ],
    [
      'You might see',
      best
        ? `about ${Math.max(1, Math.round(s.zhr * Math.sin(best.rad * RAD) * (best.moonUp ? 1 - l.lit * 0.6 : 1)))} an hour from a dark site`
        : 'very few',
    ],
  ];
  $('facts').replaceChildren(
    ...facts.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
}

function render() {
  const set = settings(dash.props);
  $('year').textContent = String(year);
  $('place').textContent = set.place || `${set.lat.toFixed(1)}°, ${set.lon.toFixed(1)}°`;
  const list = showersOf(year);
  if (!list.some((s) => s.name === pick)) {
    const now = Date.now();
    pick = (list.find((s) => s.peakMs > now - 864e5) ?? list[0]).name;
  }
  draw(list, set);
  const s = list.find((x) => x.name === pick);
  if (s) detail(s, set);
}

$('prev').addEventListener('click', () => {
  year = Math.max(1900, year - 1);
  render();
});
$('next').addEventListener('click', () => {
  year = Math.min(2100, year + 1);
  render();
});
$('this').addEventListener('click', () => {
  year = new Date().getFullYear();
  pick = '';
  render();
});

dash.onProps(() => render());
dash.onResize(() => render());
render();
