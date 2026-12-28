// Today's UV index forecast for a US ZIP code from the EPA's Envirofacts service (made by the
// National Weather Service): the peak and its EPA category, an hourly strip and any UV Alert.
const API = 'https://data.epa.gov/efservice';
const CATS = ['Low', 'Moderate', 'High', 'Very high', 'Extreme'];
const $ = (id) => document.getElementById(id);

function say(text, alert = false) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('msg').className = alert ? 'msg alert' : 'msg';
}

function level(uv) {
  if (uv >= 11) return 4;
  if (uv >= 8) return 3;
  if (uv >= 6) return 2;
  if (uv >= 3) return 1;
  return 0;
}

/** "Nov/17/2026 07 AM" → { label: '7 AM', hour: 7 } */
function hourOf(text) {
  const m = /(\d{1,2}) ?([AP]M)$/i.exec(String(text ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]) % 12;
  const pm = m[2].toUpperCase() === 'PM';
  return { label: `${Number(m[1])} ${m[2].toUpperCase()}`, hour: h + (pm ? 12 : 0) };
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (!res.ok) throw new Error(`The EPA answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return Array.isArray(json) ? json : [];
}

async function load() {
  const zip = String(dash.props.zip ?? '').trim();
  if (!/^\d{5}$/.test(zip)) {
    say('Type a five-digit US ZIP code in settings.');
    return;
  }
  try {
    const [daily, hourly] = await Promise.all([
      get(`/getEnvirofactsUVDAILY/ZIP/${zip}/JSON`),
      get(`/getEnvirofactsUVHOURLY/ZIP/${zip}/JSON`),
    ]);
    const hours = hourly
      .map((h) => ({ uv: Number(h?.UV_VALUE), at: hourOf(h?.DATE_TIME), order: Number(h?.ORDER) }))
      .filter((h) => Number.isFinite(h.uv) && h.at)
      .sort((a, b) => a.order - b.order || a.at.hour - b.at.hour);
    const day = daily[0];
    if (!day && hours.length === 0) throw new Error(`The EPA has no UV forecast for ZIP ${zip}.`);
    const where = day ?? hourly[0];
    const city = String(where?.CITY ?? '');
    const state = String(where?.STATE ?? '');
    $('place').textContent = city ? `${city}, ${state}` : `ZIP ${zip}`;
    $('date').textContent = String(
      day?.DATE ?? String(hourly[0]?.DATE_TIME ?? '').split(' ')[0],
    ).replace(/^(\w{3})\/(\d+)\/\d{4}$/, (_, m, d) => `${m} ${Number(d)}`);
    const peakHour = hours.reduce((a, b) => (b.uv > a.uv ? b : a), hours[0]);
    const peak = Number.isFinite(Number(day?.UV_INDEX))
      ? Number(day.UV_INDEX)
      : (peakHour?.uv ?? NaN);
    render(peak, peakHour, hours);
    say(
      String(day?.UV_ALERT ?? '0') === '1'
        ? 'The EPA has issued a UV Alert for this area today.'
        : '',
      true,
    );
  } catch (err) {
    dash.log('uv index failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach the EPA (${err.code}).`
        : String(err?.message ?? 'The EPA sent something unexpected.'),
    );
  }
}

function render(peak, peakHour, hours) {
  const big = $('peak');
  if (!Number.isFinite(peak)) {
    big.textContent = '–';
    big.className = 'big';
    $('cat').textContent = '';
    $('span').textContent = '';
  } else {
    big.textContent = String(Math.round(peak));
    big.className = `big u${level(peak)}`;
    $('cat').textContent = `${CATS[level(peak)]} peak`;
    const raised = hours.filter((h) => h.uv >= 3);
    $('span').textContent = raised.length
      ? `3 or more from ${raised[0].at.label} to ${raised[raised.length - 1].at.label}`
      : peakHour
        ? `Highest at ${peakHour.at.label}`
        : '';
  }
  const top = Math.max(3, ...hours.map((h) => h.uv));
  $('strip').replaceChildren(
    ...hours.map((h) => {
      const s = document.createElement('span');
      s.className = `u${level(h.uv)}`;
      s.style.height = `${Math.max(3, (h.uv / top) * 100)}%`;
      s.title = `${h.at.label}: ${h.uv}`;
      return s;
    }),
  );
  $('strip').setAttribute(
    'aria-label',
    `Hourly UV index: ${hours.map((h) => `${h.at.label} ${h.uv}`).join(', ')}`,
  );
  const ends = hours.length ? [hours[0], hours[hours.length - 1]] : [];
  $('hours').replaceChildren(
    ...ends.map((h) => {
      const s = document.createElement('span');
      s.textContent = h.at.label;
      return s;
    }),
  );
}

dash.refresh(3600, load);
dash.onProps(load);
