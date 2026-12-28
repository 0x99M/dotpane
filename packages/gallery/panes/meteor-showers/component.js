// The next meteor showers from the IMO's list of major showers, worked out in the browser (no
// network): each peak date from the Sun's ecliptic longitude (JPL's approximate elements) and
// the Moon's lit fraction at the peak from a short lunar series. Recomputed every hour.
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

/** The showers whose peak falls in the given window, each with its peak moment. */
function upcoming(fromMs, days) {
  const y = new Date(fromMs).getUTCFullYear();
  const out = [];
  for (const year of [y - 1, y, y + 1])
    for (const s of SHOWERS) {
      const peak = peakIn(year, s.peak);
      const py = new Date(peak).getUTCFullYear();
      let start = Date.UTC(py, s.from[0] - 1, s.from[1]);
      if (start > peak) start = Date.UTC(py - 1, s.from[0] - 1, s.from[1]);
      let end = Date.UTC(py, s.to[0] - 1, s.to[1], 23, 59);
      if (end < peak) end = Date.UTC(py + 1, s.to[0] - 1, s.to[1], 23, 59);
      if (end >= fromMs && peak <= fromMs + days * 864e5)
        out.push({ ...s, peakMs: peak, start, end });
    }
  return out.sort((a, b) => a.peakMs - b.peakMs);
}

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);

function moonWords(l) {
  const pct = Math.round(l.lit * 100);
  if (pct < 30) return `Moon ${pct}% lit, dark skies`;
  if (pct < 70) return `Moon ${pct}% lit`;
  return `Moon ${pct}% lit, bright moonlight`;
}

function render() {
  const now = Date.now();
  const south = dash.props.hemisphere === 'Southern';
  const count = Math.min(10, Math.max(1, Math.round(Number(dash.props.count)) || 5));
  const day = (ms) =>
    new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  const list = upcoming(now, 366).slice(0, count);
  const next = list.find((s) => s.peakMs > now - 864e5) ?? list[0];
  if (next) {
    const days = Math.round((next.peakMs - now) / 864e5);
    $('next').textContent =
      days <= 0
        ? `${next.name} peak now`
        : `${next.name} peak in ${days} day${days === 1 ? '' : 's'}`;
  }
  $('list').replaceChildren(
    ...list.map((s) => {
      const li = document.createElement('li');
      const active = now >= s.start && now <= s.end;
      const days = Math.round((s.peakMs - now) / 864e5);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = s.name;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = day(s.peakMs);
      const tags = document.createElement('div');
      tags.className = 'tags';
      const tag = (text, cls = '') => {
        const t = document.createElement('span');
        t.className = `tag ${cls}`;
        t.textContent = text;
        tags.append(t);
      };
      if (active) tag(days < 0 ? 'Active, past peak' : 'Active now', 'on');
      else tag(days === 1 ? 'tomorrow' : `in ${days} days`);
      tag(`up to ${s.zhr}/h`);
      const l = moonLight(s.peakMs);
      tag(moonWords(l), l.lit < 0.3 ? 'dark' : '');
      if (south ? s.dec > 40 : s.dec < -30) tag(`low from the ${south ? 'south' : 'north'}`);
      li.append(name, when, tags);
      return li;
    }),
  );
}

let timer;
function tick() {
  render();
  clearTimeout(timer);
  timer = setTimeout(tick, 3600000);
}

dash.onProps(() => render());
tick();
