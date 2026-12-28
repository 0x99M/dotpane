// Shows the carbon intensity of Great Britain's electricity for the current half hour from
// NESO's Carbon Intensity API every 15 minutes: the measured value, else the forecast.
const value = document.getElementById('value');
const index = document.getElementById('index');
const slot = document.getElementById('slot');
const note = document.getElementById('note');
const meter = document.getElementById('meter');
const marker = document.getElementById('marker');

function hhmm(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function show(message) {
  value.textContent = '–';
  index.textContent = '';
  note.textContent = message;
}

async function load() {
  try {
    const res = await dash.fetch('https://api.carbonintensity.org.uk/intensity', {
      headers: { accept: 'application/json' },
      cache: 900,
    });
    if (!res.ok) return show(`The Carbon Intensity API answered ${res.status}. Trying again soon.`);
    /** @type {any} */
    const json = await res.json();
    const now = Array.isArray(json?.data) ? json.data[0] : undefined;
    const actual = Number(now?.intensity?.actual);
    const forecast = Number(now?.intensity?.forecast);
    const hasActual = now?.intensity?.actual !== null && Number.isFinite(actual);
    const g = hasActual ? actual : forecast;
    if (!now || !Number.isFinite(g)) return show('No reading for this half hour yet.');
    value.textContent = String(Math.round(g));
    const level = typeof now.intensity.index === 'string' ? now.intensity.index : '';
    index.textContent = level ? level[0].toUpperCase() + level.slice(1) : '';
    index.className = `index ${level.replace(/\s+/g, '-')}`;
    const from = hhmm(now.from);
    const to = hhmm(now.to);
    slot.textContent = from && to ? `${from}–${to}` : '';
    note.textContent = hasActual
      ? Number.isFinite(forecast)
        ? `Measured · forecast was ${Math.round(forecast)}`
        : 'Measured'
      : 'Forecast · measured value not in yet';
    const pos = Math.max(0, Math.min(100, (g / 400) * 100));
    marker.style.left = `${pos}%`;
    meter.setAttribute(
      'aria-label',
      `${Math.round(g)} grams of CO₂ per kWh on a scale from 0 to 400`,
    );
  } catch (err) {
    dash.log('Carbon Intensity call failed:', err?.code ?? err);
    show('Could not reach the Carbon Intensity API.');
  }
}

dash.refresh(900, load);
