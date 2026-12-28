// Shows NOAA's planetary Kp index every 15 minutes: the latest value on a 0-9 gauge, its storm
// level, the highest Kp forecast for the next 24 hours, and an aurora estimate for a place.
const URL_KP = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
const $ = (id) => document.getElementById(id);

// Geomagnetic north pole (IGRF dipole, about 2025).
const POLE_LAT = 80.8;
const POLE_LON = -72.7;
const rad = (d) => (d * Math.PI) / 180;

function geomagneticLatitude(lat, lon) {
  const s =
    Math.sin(rad(lat)) * Math.sin(rad(POLE_LAT)) +
    Math.cos(rad(lat)) * Math.cos(rad(POLE_LAT)) * Math.cos(rad(lon - POLE_LON));
  return (Math.asin(Math.max(-1, Math.min(1, s))) * 180) / Math.PI;
}

// The aurora oval's equatorward edge moves about 2 degrees towards the equator per Kp step.
const ovalEdge = (kp) => 66.5 - 2 * kp;

function aurora(kp, lat, lon) {
  const mag = Math.abs(geomagneticLatitude(lat, lon));
  const edge = ovalEdge(kp);
  const needed = Math.max(0, Math.ceil((66.5 - mag) / 2));
  const toward = lat >= 0 ? 'northern' : 'southern';
  let chance;
  if (mag > 72 && kp < 3) chance = 'Possible, the oval may sit to the south of you';
  else if (mag >= edge) chance = 'Likely overhead on a dark, clear night';
  else if (mag >= edge - 4) chance = `Possible low on the ${toward} horizon`;
  else chance = 'Unlikely tonight';
  const needs =
    needed > 9
      ? 'Too close to the equator for the aurora.'
      : `Overhead needs about Kp ${needed}. Estimate, geomagnetic latitude ${mag.toFixed(0)}°.`;
  return { chance, needs };
}

function gScale(kp, scale) {
  if (typeof scale === 'string' && /^G[1-5]$/u.test(scale)) return scale;
  return kp >= 5 ? `G${Math.min(5, Math.floor(kp) - 4)}` : 'G0';
}

function level(kp) {
  if (kp >= 9) return 'Extreme storm';
  if (kp >= 8) return 'Severe storm';
  if (kp >= 7) return 'Strong storm';
  if (kp >= 6) return 'Moderate storm';
  if (kp >= 5) return 'Minor storm';
  if (kp >= 4) return 'Active';
  return kp >= 3 ? 'Unsettled' : 'Quiet';
}

const timeOf = (tag) => Date.parse(`${tag}Z`);
const fmtTime = (ms) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(ms);

function status(text) {
  $('status').hidden = !text;
  $('status').textContent = text;
}

function drawGauge(kp) {
  const gauge = $('gauge');
  gauge.setAttribute('aria-label', `Kp ${kp.toFixed(1)} of 9`);
  gauge.replaceChildren(
    ...Array.from({ length: 9 }, (_, i) => {
      const cell = document.createElement('span');
      if (kp >= i + 0.5 || (i === 0 && kp > 0)) cell.className = i >= 4 ? 'on storm' : 'on';
      return cell;
    }),
  );
}

async function load() {
  const props = dash.props;
  const lat = Number(props.latitude);
  const lon = Number(props.longitude);
  const place = String(props.place ?? '').trim();
  try {
    const res = await dash.fetch(URL_KP, { cache: 600 });
    if (!res.ok) return status(`NOAA answered ${res.status}. Trying again in 15 minutes.`);
    /** @type {{ time_tag: string, kp: number, observed: string, noaa_scale: string | null }[]} */
    const rows = /** @type {any[]} */ (await res.json()).filter(
      (r) => Number.isFinite(r.kp) && r.time_tag,
    );
    const known = rows.filter((r) => r.observed !== 'predicted');
    const latest = known.at(-1) ?? rows[0];
    if (!latest) return status('NOAA sent no Kp values.');
    const kp = latest.kp;
    $('kp').textContent = kp.toFixed(1);
    const g = gScale(kp, latest.noaa_scale);
    $('scale').textContent = g;
    $('scale').classList.toggle('storm', g !== 'G0');
    $('level').textContent = level(kp);
    $('updated').textContent =
      `${latest.observed === 'estimated' ? 'Est.' : 'Seen'} ${fmtTime(timeOf(latest.time_tag))}`;
    drawGauge(kp);

    // The forecast rows after the latest known one, eight 3-hour periods = 24 hours.
    const ahead = rows.slice(rows.indexOf(latest) + 1).slice(0, 8);
    if (ahead.length > 0) {
      const peak = ahead.reduce((a, b) => (b.kp > a.kp ? b : a));
      $('next').textContent =
        `Next 24 h: up to Kp ${peak.kp.toFixed(1)} (${gScale(peak.kp, peak.noaa_scale)}) around ${fmtTime(timeOf(peak.time_tag))}`;
    } else $('next').textContent = 'No forecast for the next 24 hours yet.';

    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      const peakKp = Math.max(kp, ...ahead.map((r) => r.kp));
      const a = aurora(peakKp, lat, lon);
      $('where').textContent = `Aurora chance${place ? ` in ${place}` : ''}, next 24 h`;
      $('chance').textContent = a.chance;
      $('needs').textContent = a.needs;
    } else {
      $('chance').textContent = 'Set a latitude and longitude in settings.';
      $('needs').textContent = '';
    }
    status('');
  } catch (err) {
    status(`Could not reach NOAA (${err?.code ?? 'network error'}).`);
    dash.log('SWPC call failed:', err?.code ?? err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
