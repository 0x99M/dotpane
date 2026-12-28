// The Moon for a place: today's phase, moonrise and moonset, the next four main phases, and a
// month calendar of phases. All computed in the browser from orbital formulas, no network.
// --- astronomy: low-precision Sun and Moon (Astronomical Almanac), true phases (Meeus 49) ---
const RAD = Math.PI / 180;
const sin = (deg) => Math.sin(deg * RAD);
const cos = (deg) => Math.cos(deg * RAD);
const norm = (deg) => ((deg % 360) + 360) % 360;
const julian = (ms) => ms / 86400000 + 2440587.5;
const fromJulian = (jd) => (jd - 2440587.5) * 86400000;

// Geocentric ecliptic longitude/latitude (degrees) and horizontal parallax of the Moon,
// accurate to about 0.3°, and the Sun's longitude, at time `ms`.
function sky(ms) {
  const d = julian(ms) - 2451545;
  const T = d / 36525;
  const lon =
    218.32 +
    481267.881 * T +
    6.29 * sin(135.0 + 477198.87 * T) -
    1.27 * sin(259.3 - 413335.36 * T) +
    0.66 * sin(235.7 + 890534.22 * T) +
    0.21 * sin(269.9 + 954397.74 * T) -
    0.19 * sin(357.5 + 35999.05 * T) -
    0.11 * sin(186.5 + 966404.03 * T);
  const lat =
    5.13 * sin(93.3 + 483202.02 * T) +
    0.28 * sin(228.2 + 960400.89 * T) -
    0.28 * sin(318.3 + 6003.15 * T) -
    0.17 * sin(217.6 - 407332.21 * T);
  const par =
    0.9508 +
    0.0518 * cos(135.0 + 477198.87 * T) +
    0.0095 * cos(259.3 - 413335.36 * T) +
    0.0078 * cos(235.7 + 890534.22 * T) +
    0.0028 * cos(269.9 + 954397.74 * T);
  const g = 357.528 + 0.9856003 * d;
  const sun = 280.46 + 0.9856474 * d + 1.915 * sin(g) + 0.02 * sin(2 * g);
  return { d, lon: norm(lon), lat, par, sun: norm(sun) };
}

// Phase (0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter) and lit fraction.
function phase(ms) {
  const s = sky(ms);
  const elong = norm(s.lon - s.sun);
  const psi = Math.acos(cos(s.lat) * cos(s.lon - s.sun)) / RAD;
  const dist = 6378.14 / sin(s.par); // km
  const i = Math.atan2(149598000 * sin(psi), dist - 149598000 * cos(psi)) / RAD;
  return { p: elong / 360, lit: (1 + cos(i)) / 2 };
}

// The time (ms) of the true new (kind 0) or full (kind 0.5) moon of lunation k.
function truePhase(k0, kind) {
  const k = k0 + kind;
  const T = k / 1236.85;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const M = 2.5534 + 29.1053567 * k - 0.0000014 * T * T;
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T * T + 0.00001238 * T ** 3;
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T * T - 0.00000227 * T ** 3;
  const O = 124.7746 - 1.56375588 * k + 0.0020672 * T * T;
  const c =
    kind === 0
      ? [-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208]
      : [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209];
  const jde =
    2451550.09766 +
    29.530588861 * k +
    0.00015437 * T * T +
    c[0] * sin(Mp) +
    c[1] * E * sin(M) +
    c[2] * sin(2 * Mp) +
    c[3] * sin(2 * F) +
    c[4] * E * sin(Mp - M) +
    c[5] * E * sin(Mp + M) +
    c[6] * E * E * sin(2 * M) -
    0.00111 * sin(Mp - 2 * F) -
    0.00057 * sin(Mp + 2 * F) +
    0.00056 * E * sin(2 * Mp + M) -
    0.00042 * sin(3 * Mp) +
    0.00042 * E * sin(M + 2 * F) +
    0.00038 * E * sin(M - 2 * F) -
    0.00024 * E * sin(2 * Mp - M) -
    0.00017 * sin(O);
  return fromJulian(jde) - 69000; // TT to UT, ΔT ≈ 69 s
}

// The next new and full moons after `ms`.
function nextPhases(ms, count = 2) {
  const out = [];
  let k = Math.floor((julian(ms) - 2451550.09766) / 29.530588861) - 1;
  while (out.length < count) {
    for (const kind of [0, 0.5]) {
      const t = truePhase(k, kind);
      if (t > ms && out.length < count) out.push({ kind, t });
    }
    k += 1;
  }
  return out;
}
// Altitude of the Moon's centre (degrees) at `ms` for latitude/longitude (east positive).
function moonAltitude(ms, lat, lon) {
  const s = sky(ms);
  const eps = 23.439 - 0.0000004 * s.d;
  const x = cos(s.lat) * cos(s.lon);
  const y = cos(eps) * cos(s.lat) * sin(s.lon) - sin(eps) * sin(s.lat);
  const z = sin(eps) * cos(s.lat) * sin(s.lon) + cos(eps) * sin(s.lat);
  const ra = Math.atan2(y, x) / RAD;
  const dec = Math.asin(z) / RAD;
  const ha = 280.46061837 + 360.98564736629 * s.d + lon - ra;
  const alt = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(ha)) / RAD;
  return alt - (0.7275 * s.par - 0.5667); // above 0 when the upper limb is over the horizon
}

// Moonrise and moonset between `from` and `to` (ms), found in 10-minute steps and
// interpolated; either can be missing, as the Moon skips a rise or a set about once a month.
function riseSet(from, to, lat, lon) {
  const step = 600000;
  let rise = null;
  let set = null;
  let prev = moonAltitude(from, lat, lon);
  for (let t = from + step; t <= to; t += step) {
    const alt = moonAltitude(t, lat, lon);
    const at = t - step + (step * prev) / (prev - alt);
    if (prev < 0 && alt >= 0 && rise === null) rise = at;
    if (prev >= 0 && alt < 0 && set === null) set = at;
    prev = alt;
  }
  return { rise, set, up: moonAltitude(Date.now(), lat, lon) > 0 };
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

// --- the pane ---
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
/** @type {[number, string][]} */
const NAMES = [
  [0.0339, 'New moon'],
  [0.216, 'Waxing crescent'],
  [0.284, 'First quarter'],
  [0.466, 'Waxing gibbous'],
  [0.534, 'Full moon'],
  [0.716, 'Waning gibbous'],
  [0.784, 'Last quarter'],
  [0.966, 'Waning crescent'],
  [1.01, 'New moon'],
];
/** @type {[number, string][]} */
const EVENTS = [
  [0, 'New moon'],
  [0.25, 'First quarter'],
  [0.5, 'Full moon'],
  [0.75, 'Last quarter'],
];
const phaseName = (p) => NAMES.find(([end]) => p < end)[1];
const $ = (id) => document.getElementById(id);
let place = { lat: 51.5074, lon: -0.1278, name: 'London', tz: 'Europe/London' };
let shown = { y: 0, m: 0 }; // month on screen, m 1-12
let selected = ''; // y-m-d of the day in the panel
let timer;

function litPath(p, lit, r = 44, c = 50) {
  const rx = (r * Math.abs(1 - 2 * lit)).toFixed(2);
  const waxing = p < 0.5;
  const outer = waxing ? 1 : 0;
  const inner = lit < 0.5 === waxing ? 0 : 1;
  return `M${c} ${c - r}A${r} ${r} 0 0 ${outer} ${c} ${c + r}A${rx} ${r} 0 0 ${inner} ${c} ${c - r}Z`;
}

function moonSvg(ms, label) {
  const { p, lit } = phase(ms);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('class', 'moon');
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${phaseName(p)}, ${Math.round(lit * 100)}% lit`);
  } else svg.setAttribute('aria-hidden', 'true');
  const disc = document.createElementNS(SVG, 'circle');
  disc.setAttribute('cx', '50');
  disc.setAttribute('cy', '50');
  disc.setAttribute('r', '46');
  disc.setAttribute('class', 'dark');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', litPath(p, lit, 46));
  path.setAttribute('class', 'lit');
  if (place.lat < 0) path.setAttribute('transform', 'matrix(-1 0 0 1 100 0)');
  svg.append(disc, path);
  return svg;
}

const fmt = (opts) => new Intl.DateTimeFormat('en-GB', { timeZone: place.tz, ...opts });
const keyOf = (f) => `${f.y}-${f.m}-${f.d}`;

// The moment the phase reaches `target` inside [a, b], by bisection.
function crossing(a, b, target) {
  const behind = (t) => (target - phase(t).p + 1.5) % 1 > 0.5; // still before the target
  let lo = a;
  let hi = b;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    if (behind(mid)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Main phases in [from, to): quarters by bisection, new and full refined with Meeus.
function events(from, to) {
  const out = [];
  for (let a = from; a < to; a += DAY) {
    const b = Math.min(a + DAY, to);
    const pa = phase(a).p;
    const step = (phase(b).p - pa + 1) % 1;
    for (const [q, name] of EVENTS) {
      if ((q - pa + 1) % 1 >= step) continue;
      let t = crossing(a, b, q);
      if (q === 0 || q === 0.5) {
        const exact = nextPhases(t - 2 * DAY, 4).find(
          (n) => n.kind === q && Math.abs(n.t - t) < DAY,
        );
        if (exact) t = exact.t;
      }
      out.push({ t, name });
    }
  }
  return out;
}

function renderDay(now) {
  const [y, m, d] = selected.split('-').map(Number);
  const from = zoneMidnight(y, m, d, place.tz);
  const to = zoneMidnight(y, m, d + 1, place.tz);
  const isToday = keyOf(zoneFields(now, place.tz)) === selected;
  const at = isToday ? now : from + (to - from) / 2;
  const { p, lit } = phase(at);
  $('big').replaceChildren(moonSvg(at, true));
  $('name').textContent = phaseName(p);
  $('day').textContent = isToday
    ? `Today in ${place.name}`
    : fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(from + 3600000 * 12);
  $('lit').textContent = `${Math.round(lit * 100)}% lit · ${(p * 29.53).toFixed(1)} days old`;
  const r = riseSet(from, to, place.lat, place.lon);
  const time = fmt({ hour: '2-digit', minute: '2-digit' });
  $('rise').textContent = r.rise === null ? 'No rise' : time.format(r.rise);
  $('set').textContent = r.set === null ? 'No set' : time.format(r.set);
  $('up').textContent = isToday
    ? r.up
      ? 'The Moon is up now.'
      : 'The Moon is below the horizon now.'
    : '';
}

function renderNext(now) {
  const list = events(now, now + 32 * DAY).slice(0, 4);
  const f = fmt({
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  $('next').replaceChildren(
    ...list.map((e) => {
      const li = document.createElement('li');
      li.innerHTML = '<span></span><b></b>';
      li.children[0].textContent = e.name;
      li.children[1].textContent = f.format(e.t);
      return li;
    }),
  );
}

function renderMonth(now) {
  const { y, m } = shown;
  const first = zoneMidnight(y, m, 1, place.tz);
  const end = zoneMidnight(y, m + 1, 1, place.tz);
  const days = Math.round((end - first) / DAY);
  $('month').textContent = fmt({ month: 'long', year: 'numeric' }).format(first + 3600000 * 12);
  const marks = new Map();
  const hm = fmt({ hour: '2-digit', minute: '2-digit' });
  for (const e of events(first, end)) marks.set(keyOf(zoneFields(e.t, place.tz)), e);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  const cells = [];
  for (const dow of ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']) {
    const s = document.createElement('span');
    s.className = 'dow';
    s.textContent = dow;
    cells.push(s);
  }
  for (let i = 0; i < lead; i += 1) cells.push(document.createElement('span'));
  const today = keyOf(zoneFields(now, place.tz));
  for (let d = 1; d <= days; d += 1) {
    const from = zoneMidnight(y, m, d, place.tz);
    const noon = from + 12 * 3600000;
    const key = `${y}-${m}-${d}`;
    const b = document.createElement('button');
    b.type = 'button';
    const ev = marks.get(key);
    b.className = `${key === today ? 'today' : ''}${key === selected ? ' on' : ''}${ev ? ' event' : ''}`;
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(d);
    const pct = document.createElement('span');
    pct.className = 'pct';
    pct.textContent = ev
      ? `${ev.name.split(' ')[0]} ${hm.format(ev.t)}`
      : `${Math.round(phase(noon).lit * 100)}%`;
    b.append(num, moonSvg(noon, false), pct);
    b.setAttribute('aria-pressed', String(key === selected));
    b.setAttribute(
      'aria-label',
      `${d}: ${ev ? `${ev.name} at ${hm.format(ev.t)}` : `${phaseName(phase(noon).p)}, ${Math.round(phase(noon).lit * 100)}% lit`}`,
    );
    b.addEventListener('click', () => {
      selected = key;
      render();
    });
    cells.push(b);
  }
  $('cal').replaceChildren(...cells);
}

function render() {
  clearTimeout(timer);
  const now = Date.now();
  renderDay(now);
  renderNext(now);
  renderMonth(now);
  timer = setTimeout(render, 600000);
}

function goToday() {
  const f = zoneFields(Date.now(), place.tz);
  shown = { y: f.y, m: f.m };
  selected = keyOf(f);
}
function move(n) {
  const d = new Date(Date.UTC(shown.y, shown.m - 1 + n, 1));
  shown = { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 };
  render();
}
$('prev').addEventListener('click', () => move(-1));
$('nextm').addEventListener('click', () => move(1));
$('today').addEventListener('click', () => {
  goToday();
  render();
});

function settings(props) {
  const lat = Number(props.latitude);
  const lon = Number(props.longitude);
  const tz = String(props.timeZone ?? '').trim();
  const notes = [];
  const okPlace =
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  if (!okPlace) notes.push('Latitude or longitude is out of range; showing London.');
  if (tz !== '' && !validZone(tz)) notes.push(`Unknown time zone "${tz}"; using yours.`);
  place = {
    lat: okPlace ? lat : 51.5074,
    lon: okPlace ? lon : -0.1278,
    name: String(props.place ?? '').trim() || 'your place',
    tz: tz !== '' && validZone(tz) ? tz : undefined,
  };
  $('note').textContent = notes.join(' ');
  goToday();
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
