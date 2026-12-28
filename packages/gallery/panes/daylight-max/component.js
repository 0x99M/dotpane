// Daylight for a place in depth: sunrise, sunset and day length with the change since
// yesterday, twilight and the golden and blue hours, the day as a colour band, and a chart of
// day length over the year. Computed in the browser with NOAA's solar equations, no network.
// --- NOAA solar calculator (after the NOAA Global Monitoring Laboratory spreadsheet) ---
const RAD = Math.PI / 180;
const sin = (deg) => Math.sin(deg * RAD);
const cos = (deg) => Math.cos(deg * RAD);

// Declination (degrees) and equation of time (minutes) at time `ms`.
function sunAt(ms) {
  const T = (ms / 86400000 + 2440587.5 - 2451545) / 36525;
  const L0 = (((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360) + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C =
    sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    sin(2 * M) * (0.019993 - 0.000101 * T) +
    sin(3 * M) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * sin(omega);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * cos(omega);
  const decl = Math.asin(sin(eps) * sin(lambda)) / RAD;
  const y = Math.tan((eps / 2) * RAD) ** 2;
  const eq =
    (4 / RAD) *
    (y * sin(2 * L0) -
      2 * e * sin(M) +
      4 * e * y * sin(M) * cos(2 * L0) -
      0.5 * y * y * sin(4 * L0) -
      1.25 * e * e * sin(2 * M));
  return { decl, eq };
}

// When the Sun's centre crosses altitude `h` on the calendar day that starts at UTC midnight
// `base`, for latitude/longitude (east positive). Returns ms, or null when it never does.
function sunEvent(base, lat, lon, h, rising) {
  let t = base + (720 - 4 * lon) * 60000;
  for (let i = 0; i < 3; i += 1) {
    const { decl, eq } = sunAt(t);
    const c = (sin(h) - sin(lat) * sin(decl)) / (cos(lat) * cos(decl));
    if (c < -1 || c > 1) return null;
    const ha = Math.acos(c) / RAD;
    t = base + (720 - 4 * lon - eq + (rising ? -4 : 4) * ha) * 60000;
  }
  return t;
}

function solarNoon(base, lon) {
  let t = base + (720 - 4 * lon) * 60000;
  t = base + (720 - 4 * lon - sunAt(t).eq) * 60000;
  return base + (720 - 4 * lon - sunAt(t).eq) * 60000;
}

// Is the Sun up all day (true) or down all day (false) when there is no sunrise?
function polarDay(base, lat, lon) {
  const { decl } = sunAt(solarNoon(base, lon));
  return 90 - Math.abs(lat - decl) > -0.833;
}

// Day length in ms on that day, 0 or 24 h when the Sun does not set or rise.
function dayLength(base, lat, lon) {
  const rise = sunEvent(base, lat, lon, -0.833, true);
  const set = sunEvent(base, lat, lon, -0.833, false);
  if (rise === null || set === null) return polarDay(base, lat, lon) ? 86400000 : 0;
  return set - rise;
}
// --- time zones: wall-clock fields and midnights in an IANA zone (undefined = your own) ---
const zoneFormats = new Map();
function zoneFields(ms, tz) {
  const id = tz ?? '';
  if (!zoneFormats.has(id))
    zoneFormats.set(
      id,
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      }),
    );
  const p = Object.fromEntries(
    zoneFormats
      .get(id)
      .formatToParts(ms)
      .map((x) => [x.type, x.value]),
  );
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
function zoneOffset(ms, tz) {
  const f = zoneFields(ms, tz);
  return Date.UTC(f.y, f.m - 1, f.d, f.h, f.mi, f.s) - Math.floor(ms / 1000) * 1000;
}
// The moment a calendar day (month 1-12; overflowing days roll on) starts in the zone.
function zoneMidnight(y, m, d, tz) {
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - zoneOffset(guess, tz);
  return guess - zoneOffset(first, tz);
}
function validZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Altitude of the Sun's centre (degrees) at `ms`, from the NOAA hour angle.
function sunAltitude(ms, lat, lon) {
  const { decl, eq } = sunAt(ms);
  const minutes = (((ms / 60000) % 1440) + 1440) % 1440;
  const ha = (minutes + eq + 4 * lon) / 4 - 180;
  return Math.asin(sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(ha)) / RAD;
}

// --- the pane ---
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
/** @type {[number, string, string][]} */
const BANDS = [
  [-18, 'Night', 'night'],
  [-12, 'Astronomical twilight', 'astro'],
  [-6, 'Nautical twilight', 'nautical'],
  [-4, 'Blue hour', 'blue'],
  [6, 'Golden hour', 'golden'],
  [91, 'Daylight', 'day'],
];
let place = { lat: 51.5074, lon: -0.1278, name: 'London', tz: 'Europe/London' };
let hour12 = false;
let timer;

const node = (name, attrs, text) => {
  const n = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
};
const length = (ms) => {
  const min = Math.round(ms / 60000);
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
};
function change(ms) {
  const s = Math.round(Math.abs(ms) / 1000);
  return `${s >= 60 ? `${Math.floor(s / 60)} min ` : ''}${s % 60} s`;
}

function renderBand(from, to, now) {
  const W = 480;
  const parts = [];
  const step = 300000;
  const x = (t) => (((t - from) / (to - from)) * W).toFixed(2);
  // One rectangle per stretch of the same light, from 5-minute samples.
  let start = from;
  let last = '';
  for (let t = from; t <= to; t += step) {
    const cls =
      t < to ? BANDS.find(([max]) => sunAltitude(t + step / 2, place.lat, place.lon) < max)[2] : '';
    if (cls === last) continue;
    if (last !== '')
      parts.push(
        node('rect', {
          x: x(start),
          y: 0,
          width: Number(x(t)) - Number(x(start)),
          height: 22,
          class: last,
        }),
      );
    start = t;
    last = cls;
  }
  if (now >= from && now < to) {
    const x = ((now - from) / (to - from)) * W;
    parts.push(node('line', { x1: x, x2: x, y1: 0, y2: 22, class: 'now' }));
  }
  $('band').replaceChildren(...parts);
}

function renderYear(y, today) {
  const W = 300;
  const H = 120;
  const days = Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / 86400000);
  const lengths = Array.from({ length: days }, (_, i) =>
    dayLength(Date.UTC(y, 0, 1 + i), place.lat, place.lon),
  );
  const xOf = (i) => 20 + (i / (days - 1)) * (W - 24);
  const yOf = (ms) => 6 + (1 - ms / 86400000) * (H - 22);
  const parts = [];
  for (const h of [0, 6, 12, 18, 24]) {
    parts.push(
      node('line', {
        x1: 20,
        x2: W - 4,
        y1: yOf(h * 3600000),
        y2: yOf(h * 3600000),
        class: 'grid',
      }),
    );
    parts.push(node('text', { x: 16, y: yOf(h * 3600000) + 3, 'text-anchor': 'end' }, `${h}h`));
  }
  'JFMAMJJASOND'.split('').forEach((m, i) => {
    const day = Math.round((Date.UTC(y, i, 15) - Date.UTC(y, 0, 1)) / 86400000);
    parts.push(node('text', { x: xOf(day), y: H, 'text-anchor': 'middle' }, m));
  });
  const d = lengths
    .map((ms, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yOf(ms).toFixed(1)}`)
    .join('');
  parts.push(node('path', { d, class: 'line' }));
  if (today >= 0 && today < days)
    parts.push(node('circle', { cx: xOf(today), cy: yOf(lengths[today]), r: 4.5, class: 'today' }));
  $('year').replaceChildren(...parts);
  const longest = Math.max(...lengths);
  const shortest = Math.min(...lengths);
  $('year').setAttribute(
    'aria-label',
    `Day length through ${y}: longest ${length(longest)}, shortest ${length(shortest)}`,
  );
  $('extremes').textContent = `Longest ${length(longest)} · shortest ${length(shortest)}`;
}

function render() {
  clearTimeout(timer);
  const now = Date.now();
  const f = zoneFields(now, place.tz);
  const base = Date.UTC(f.y, f.m - 1, f.d);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: place.tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12,
  });
  const at = (h, rising) => sunEvent(base, place.lat, place.lon, h, rising);
  const show = (t) => (t === null ? '--:--' : time.format(t));
  const span = (a, b) => (a === null && b === null ? 'None today' : `${show(a)} – ${show(b)}`);
  const rise = at(-0.833, true);
  const set = at(-0.833, false);
  const noon = solarNoon(base, place.lon);
  const len = dayLength(base, place.lat, place.lon);
  const diff = len - dayLength(base - 86400000, place.lat, place.lon);

  $('place').textContent = place.name;
  $('date').textContent = new Intl.DateTimeFormat('en-GB', {
    timeZone: place.tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
  $('rise').textContent = show(rise);
  $('set').textContent = show(set);
  $('len').textContent = length(len);
  $('diff').textContent =
    Math.abs(diff) < 1000
      ? 'Same as yesterday'
      : `${change(diff)} ${diff > 0 ? 'longer' : 'shorter'} than yesterday`;
  $('noon').textContent = time.format(noon);
  $('peak').textContent = `Sun up to ${Math.round(sunAltitude(noon, place.lat, place.lon))}°`;
  const polar = rise === null || set === null;
  $('polar').textContent = polar
    ? polarDay(base, place.lat, place.lon)
      ? 'The Sun does not set today.'
      : 'The Sun does not rise today.'
    : '';
  const rows = [
    ['Astronomical dawn', show(at(-18, true))],
    ['Nautical dawn', show(at(-12, true))],
    ['Morning blue hour', span(at(-6, true), at(-4, true))],
    ['Morning golden hour', span(at(-4, true), at(6, true))],
    ['Evening golden hour', span(at(6, false), at(-4, false))],
    ['Evening blue hour', span(at(-4, false), at(-6, false))],
    ['Nautical dusk', show(at(-12, false))],
    ['Astronomical dusk', show(at(-18, false))],
  ];
  $('table').replaceChildren(
    ...rows.map(([label, value]) => {
      const tr = document.createElement('tr');
      tr.innerHTML = '<th scope="row"></th><td></td>';
      tr.children[0].textContent = label;
      tr.children[1].textContent = value;
      if (label.includes('golden')) tr.className = 'row-golden';
      if (label.includes('blue')) tr.className = 'row-blue';
      return tr;
    }),
  );
  const from = zoneMidnight(f.y, f.m, f.d, place.tz);
  renderBand(from, zoneMidnight(f.y, f.m, f.d + 1, place.tz), now);
  renderYear(f.y, Math.round((base - Date.UTC(f.y, 0, 1)) / 86400000));
  timer = setTimeout(render, 60000);
}

function settings(props) {
  const lat = Number(props.latitude);
  const lon = Number(props.longitude);
  const tz = String(props.timeZone ?? '').trim();
  const ok =
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const notes = [];
  if (!ok) notes.push('Latitude or longitude is out of range; showing London.');
  if (tz !== '' && !validZone(tz)) notes.push(`Unknown time zone "${tz}"; using yours.`);
  place = {
    lat: ok ? lat : 51.5074,
    lon: ok ? lon : -0.1278,
    name: String(props.place ?? '').trim() || 'Your place',
    tz: tz !== '' && validZone(tz) ? tz : undefined,
  };
  hour12 = props.hour12 === true;
  $('warn').textContent = notes.join(' ');
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
