// The Moon's phase now, drawn in SVG, with its illumination, age and the next full and new
// moons. Computed in the browser from orbital formulas (no network); redrawn every 10 minutes.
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

// --- drawing and the pane ---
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
const phaseName = (p) => NAMES.find(([end]) => p < end)[1];

// The lit part as a path on a disc of radius 44 at (50, 50): the bright half-circle plus the
// terminator, a half-ellipse. North of the equator the waxing Moon is lit on the right.
function litPath(p, lit) {
  const rx = (44 * Math.abs(1 - 2 * lit)).toFixed(2);
  const waxing = p < 0.5;
  const outer = waxing ? 1 : 0;
  const inner = lit < 0.5 === waxing ? 0 : 1;
  return `M50 6A44 44 0 0 ${outer} 50 94A${rx} 44 0 0 ${inner} 50 6Z`;
}

const when = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
let south = false;
let timer;

function render() {
  clearTimeout(timer);
  const now = Date.now();
  const { p, lit } = phase(now);
  const name = phaseName(p);
  const path = document.getElementById('lit');
  path.setAttribute('d', litPath(p, lit));
  path.setAttribute('transform', south ? 'matrix(-1 0 0 1 100 0)' : '');
  document
    .getElementById('moon')
    .setAttribute('aria-label', `${name}, ${Math.round(lit * 100)}% lit`);
  document.getElementById('name').textContent = name;
  document.getElementById('lit-pct').textContent = `${Math.round(lit * 100)}%`;
  document.getElementById('age').textContent = `${(p * 29.53).toFixed(1)} days`;
  const next = nextPhases(now, 2);
  for (const n of next) {
    const el = document.getElementById(n.kind === 0 ? 'new' : 'full');
    const days = Math.round((n.t - now) / 86400000);
    el.textContent = `${when.format(n.t)} · ${days === 0 ? 'today' : `in ${days} ${days === 1 ? 'day' : 'days'}`}`;
  }
  timer = setTimeout(render, 600000);
}

function settings(props) {
  south = props.hemisphere === 'Southern';
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
