// A live chart of the sky of a place, worked out in the browser (no network): the Sun, the Moon
// and the seven planets from JPL's approximate orbital elements and a short lunar series, about 50
// bright stars, three constellation shapes and the ecliptic, with a 24-hour time slider and a
// table of rise, highest and set times. Recomputed every minute while the slider is at Now.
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

const INNER = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'];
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
const SVG = 'http://www.w3.org/2000/svg';
// Bright stars: name, right ascension (hours), declination (degrees), magnitude (J2000).
const STARS = [
  ['Sirius', 6.752, -16.716, -1.46],
  ['Canopus', 6.399, -52.696, -0.74],
  ['Arcturus', 14.261, 19.182, -0.05],
  ['Rigil Kentaurus', 14.66, -60.834, -0.27],
  ['Vega', 18.616, 38.784, 0.03],
  ['Capella', 5.278, 45.998, 0.08],
  ['Rigel', 5.242, -8.202, 0.13],
  ['Procyon', 7.655, 5.225, 0.34],
  ['Achernar', 1.629, -57.237, 0.46],
  ['Betelgeuse', 5.919, 7.407, 0.5],
  ['Hadar', 14.064, -60.373, 0.61],
  ['Altair', 19.846, 8.868, 0.76],
  ['Acrux', 12.443, -63.099, 0.77],
  ['Aldebaran', 4.599, 16.509, 0.86],
  ['Antares', 16.49, -26.432, 0.96],
  ['Spica', 13.42, -11.161, 0.97],
  ['Pollux', 7.755, 28.026, 1.14],
  ['Fomalhaut', 22.961, -29.622, 1.16],
  ['Deneb', 20.69, 45.28, 1.25],
  ['Mimosa', 12.795, -59.689, 1.25],
  ['Regulus', 10.14, 11.967, 1.35],
  ['Adhara', 6.977, -28.972, 1.5],
  ['Castor', 7.577, 31.888, 1.58],
  ['Shaula', 17.56, -37.104, 1.62],
  ['Gacrux', 12.519, -57.113, 1.63],
  ['Bellatrix', 5.419, 6.35, 1.64],
  ['Elnath', 5.438, 28.608, 1.65],
  ['Alnilam', 5.604, -1.202, 1.69],
  ['Alnitak', 5.679, -1.943, 1.77],
  ['Mintaka', 5.533, -0.299, 2.23],
  ['Saiph', 5.796, -9.67, 2.09],
  ['Alioth', 12.9, 55.96, 1.77],
  ['Dubhe', 11.062, 61.751, 1.79],
  ['Merak', 11.031, 56.382, 2.37],
  ['Phecda', 11.897, 53.695, 2.44],
  ['Megrez', 12.257, 57.033, 3.31],
  ['Mizar', 13.399, 54.925, 2.04],
  ['Alkaid', 13.792, 49.313, 1.86],
  ['Mirfak', 3.405, 49.861, 1.79],
  ['Polaris', 2.53, 89.264, 1.98],
  ['Kaus Australis', 18.403, -34.385, 1.85],
  ['Alhena', 6.628, 16.399, 1.93],
  ['Peacock', 20.427, -56.735, 1.94],
  ['Hamal', 2.12, 23.462, 2.0],
  ['Alphard', 9.46, -8.659, 1.98],
  ['Denebola', 11.818, 14.572, 2.14],
  ['Schedar', 0.675, 56.537, 2.24],
  ['Caph', 0.153, 59.15, 2.28],
  ['Navi', 0.945, 60.717, 2.47],
  ['Ruchbah', 1.43, 60.235, 2.68],
  ['Segin', 1.907, 63.67, 3.37],
];
const LINES = [
  ['Betelgeuse', 'Bellatrix'],
  ['Bellatrix', 'Mintaka'],
  ['Betelgeuse', 'Alnitak'],
  ['Mintaka', 'Alnilam'],
  ['Alnilam', 'Alnitak'],
  ['Alnitak', 'Saiph'],
  ['Mintaka', 'Rigel'],
  ['Dubhe', 'Merak'],
  ['Merak', 'Phecda'],
  ['Phecda', 'Megrez'],
  ['Megrez', 'Dubhe'],
  ['Megrez', 'Alioth'],
  ['Alioth', 'Mizar'],
  ['Mizar', 'Alkaid'],
  ['Segin', 'Ruchbah'],
  ['Ruchbah', 'Navi'],
  ['Navi', 'Schedar'],
  ['Schedar', 'Caph'],
];

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const chart = $('chart');
const slider = /** @type {HTMLInputElement} */ ($('slider'));
let start = Date.now();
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
    names: props.outer === false ? INNER : [...INNER, 'Uranus', 'Neptune'],
  };
}

function clock(ms, s) {
  if (!Number.isFinite(ms)) return '–';
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: s.hour12,
    timeZone: s.tz,
  });
}

function stamp(ms, s) {
  return new Date(ms).toLocaleString([], {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: s.hour12,
    timeZone: s.tz,
  });
}

const mag = (m) => (Number.isFinite(m) ? `mag ${m < 0 ? '−' : ''}${Math.abs(m).toFixed(1)}` : '');

/** Times the Sun crosses `limit` degrees going down and then coming up, within a day of `ms`. */
function sunCross(ms, s, limit) {
  const alt = (t) => sky(t, s.lat, s.lon, [])[0].alt - limit;
  let down = NaN;
  let up = NaN;
  let prev = alt(ms);
  for (let t = ms + 6e5; t <= ms + 864e5; t += 6e5) {
    const a = alt(t);
    if (prev >= 0 && a < 0 && !Number.isFinite(down)) down = t - (6e5 * a) / (a - prev);
    if (prev < 0 && a >= 0 && !Number.isFinite(up)) up = t - (6e5 * a) / (a - prev);
    prev = a;
  }
  return { down, up };
}

function el(name, attrs = {}, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = String(text);
  return e;
}

function draw(bodies, ms, s, night) {
  const size = 300;
  const c = size / 2;
  const R = c - 16;
  // Zenith in the middle, horizon at the edge; north up and east on the left.
  const xy = (alt, az) => {
    const r = (R * (90 - alt)) / 90;
    return [c - r * Math.sin(az * RAD), c - r * Math.cos(az * RAD)];
  };
  const ink = night ? '#f1f3f5' : '#1a1c1f';
  const faint = night ? '#555d6a' : '#b8bec7';
  chart.setAttribute('viewBox', `0 0 ${size} ${size}`);
  const parts = [
    el('circle', { cx: c, cy: c, r: R, fill: night ? '#1a1c1f' : '#f1f3f5', stroke: '#1a1c1f' }),
    el('circle', {
      cx: c,
      cy: c,
      r: (R * 2) / 3,
      fill: 'none',
      stroke: faint,
      'stroke-dasharray': '2 3',
    }),
    el('circle', {
      cx: c,
      cy: c,
      r: R / 3,
      fill: 'none',
      stroke: faint,
      'stroke-dasharray': '2 3',
    }),
  ];
  for (const [label, az] of [
    ['N', 0],
    ['E', 90],
    ['S', 180],
    ['W', 270],
  ]) {
    const [x, y] = xy(-13, Number(az));
    parts.push(
      el(
        'text',
        { x, y: y + 4, 'text-anchor': 'middle', fill: 'currentColor', 'font-weight': 700 },
        label,
      ),
    );
  }
  // The ecliptic, sampled every 5 degrees of longitude.
  const T = (julian(ms) - 2451545) / 36525;
  let path = '';
  for (let lon = 0; lon <= 360; lon += 5) {
    const eq = equatorial([Math.cos(lon * RAD), Math.sin(lon * RAD), 0], T);
    const h = horizon(eq.ra, eq.dec, ms, s.lat, s.lon);
    if (h.alt < 0) {
      path += ' ';
      continue;
    }
    const [x, y] = xy(h.alt, h.az);
    path += `${path.endsWith(' ') || !path ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  if (path.trim())
    parts.push(
      el('path', {
        d: path.trim(),
        fill: 'none',
        stroke: '#c9f24d',
        'stroke-width': 0.8,
        'stroke-dasharray': '4 3',
      }),
    );
  const stars = new Map();
  for (const [name, ra, dec, m] of STARS) {
    const h = horizon(Number(ra) * 15 * RAD, Number(dec) * RAD, ms, s.lat, s.lon);
    if (h.alt > 0) stars.set(name, { ...h, m: Number(m) });
  }
  for (const [a, b] of LINES) {
    const p = stars.get(a);
    const q = stars.get(b);
    if (!p || !q) continue;
    const [x1, y1] = xy(p.alt, p.az);
    const [x2, y2] = xy(q.alt, q.az);
    parts.push(el('line', { x1, y1, x2, y2, stroke: faint, 'stroke-width': 0.7 }));
  }
  for (const [name, st] of stars) {
    const [x, y] = xy(st.alt, st.az);
    const dot = el('circle', { cx: x, cy: y, r: Math.max(0.7, 2.6 - st.m * 0.7), fill: ink });
    dot.append(el('title', {}, `${name}, ${mag(st.m)}`));
    parts.push(dot);
  }
  for (const b of bodies) {
    if (b.alt < 0) continue;
    const [x, y] = xy(b.alt, b.az);
    const big = b.name === 'Sun' || b.name === 'Moon';
    const g = el('g');
    g.append(
      el('circle', {
        cx: x,
        cy: y,
        r: big ? 7 : 4,
        fill: b.name === 'Moon' ? '#e3f7a8' : '#c9f24d',
        stroke: '#1a1c1f',
      }),
      el(
        'text',
        { x: x + (big ? 9 : 6), y: y + 3, fill: night ? '#c9f24d' : '#3f5800', 'font-weight': 700 },
        b.name,
      ),
      el(
        'title',
        {},
        `${b.name}: ${COMPASS[Math.round(b.az / 22.5) % 16]}, ${Math.round(b.alt)}° up`,
      ),
    );
    if (b.name === pick)
      g.append(
        el('circle', { cx: x, cy: y, r: 11, fill: 'none', stroke: ink, 'stroke-width': 1.5 }),
      );
    parts.push(g);
  }
  const up = bodies.filter((b) => b.alt > 0 && b.name !== 'Sun').map((b) => b.name);
  chart.setAttribute(
    'aria-label',
    `Sky chart at ${stamp(ms, s)}. Above the horizon: ${up.join(', ') || 'no planets or Moon'}.`,
  );
  chart.replaceChildren(...parts);
}

function render() {
  const s = settings(dash.props);
  const ms = start + Number(slider.value) * 15 * 6e4;
  $('place').textContent = s.place || `${s.lat.toFixed(2)}°, ${s.lon.toFixed(2)}°`;
  $('when').textContent = Number(slider.value) === 0 ? `Now · ${clock(ms, s)}` : stamp(ms, s);
  const bodies = sky(ms, s.lat, s.lon, s.names);
  const sun = bodies[0];
  const skyEl = $('sky');
  skyEl.textContent = sun.alt > -0.833 ? 'Daylight' : sun.alt > -18 ? 'Twilight' : 'Dark sky';
  skyEl.dataset.sky = sun.alt > -0.833 ? 'day' : 'night';
  draw(bodies, ms, s, sun.alt < -6);

  const set = sunCross(ms, s, -0.833);
  const dark = sunCross(ms, s, -18);
  $('dark').textContent = [
    Number.isFinite(set.down) && `Sunset ${clock(set.down, s)}`,
    Number.isFinite(dark.down)
      ? `dark from ${clock(dark.down, s)} to ${clock(dark.up, s)}`
      : 'no full darkness in the next day',
    Number.isFinite(set.up) && `sunrise ${clock(set.up, s)}`,
  ]
    .filter(Boolean)
    .join(' · ');

  $('rows').replaceChildren(
    ...bodies.map((b) => {
      const ev = riseSet(b.name, ms, s.lat, s.lon, s.names);
      const tr = document.createElement('tr');
      if (b.name === pick) tr.className = 'pick';
      const name = document.createElement('button');
      name.type = 'button';
      name.textContent = b.name;
      name.setAttribute('aria-pressed', String(b.name === pick));
      name.addEventListener('click', () => {
        pick = pick === b.name ? '' : b.name;
        render();
      });
      const small = document.createElement('small');
      small.textContent =
        b.name === 'Moon' ? `${Math.round(b.lit * 100)}% lit` : b.name === 'Sun' ? '' : mag(b.mag);
      const cells = [
        b.alt > 0 ? `${COMPASS[Math.round(b.az / 22.5) % 16]} ${Math.round(b.alt)}°` : 'down',
        clock(ev.rise, s),
        ev.top > 0 ? `${clock(ev.transit, s)} · ${Math.round(ev.top)}°` : 'stays down',
        clock(ev.set, s),
      ];
      const first = document.createElement('td');
      first.append(name, small);
      tr.append(first);
      cells.forEach((text, k) => {
        const td = document.createElement('td');
        td.textContent = text;
        if (k === 0 && b.alt <= 0) td.className = 'down';
        tr.append(td);
      });
      return tr;
    }),
  );
}

slider.addEventListener('input', render);
$('now').addEventListener('click', () => {
  start = Date.now();
  slider.value = '0';
  render();
});

let timer;
function tick() {
  if (Number(slider.value) === 0) {
    start = Date.now();
    render();
  }
  clearTimeout(timer);
  timer = setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
}

dash.onProps(() => render());
tick();
