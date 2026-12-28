// Sunrise, sunset, day length and solar noon for a place in the props, with the Sun's
// position on its arc. Computed in the browser with NOAA's solar equations, no network.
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
function validZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// --- the pane ---
const $ = (id) => document.getElementById(id);
let place = { lat: 51.5074, lon: -0.1278, name: 'London', tz: 'Europe/London' };
let hour12 = false;
let timer;

function duration(ms) {
  const min = Math.round(ms / 60000);
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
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
  const rise = sunEvent(base, place.lat, place.lon, -0.833, true);
  const set = sunEvent(base, place.lat, place.lon, -0.833, false);
  const noon = solarNoon(base, place.lon);
  $('place').textContent = place.name;
  $('date').textContent = new Intl.DateTimeFormat('en-GB', {
    timeZone: place.tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(now);
  $('noon').textContent = time.format(noon);
  const sun = $('sun');
  if (rise === null || set === null) {
    const up = polarDay(base, place.lat, place.lon);
    $('rise').textContent = '--:--';
    $('set').textContent = '--:--';
    $('length').textContent = up ? '24 h' : '0 h';
    $('note').textContent = up ? 'The Sun does not set today.' : 'The Sun does not rise today.';
    sun.setAttribute('cx', up ? '100' : '-20');
    sun.setAttribute('cy', up ? '14' : '-20');
  } else {
    $('rise').textContent = time.format(rise);
    $('set').textContent = time.format(set);
    $('length').textContent = duration(set - rise);
    const share = (now - rise) / (set - rise);
    const day = share >= 0 && share <= 1;
    $('note').textContent = day
      ? `${duration(set - now)} of daylight left`
      : now < rise
        ? `Sunrise in ${duration(rise - now)}`
        : 'The Sun has set.';
    // On the arc while it is up, under the horizon line at the ends when it is not.
    const a = Math.PI * (1 - Math.min(Math.max(share, 0), 1));
    sun.setAttribute('cx', (100 + 86 * Math.cos(a)).toFixed(1));
    sun.setAttribute('cy', day ? (96 - 82 * Math.sin(a)).toFixed(1) : '106');
  }
  $('arc').setAttribute(
    'aria-label',
    `Daylight in ${place.name}: sunrise ${$('rise').textContent}, sunset ${$('set').textContent}`,
  );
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
