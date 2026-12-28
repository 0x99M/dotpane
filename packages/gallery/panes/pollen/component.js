// Today's grass, tree and weed pollen at a place on Google's Universal Pollen Index (0–5), with
// the highest plants, from the Google Maps Platform Pollen API and the user's own key.
const API = 'https://pollen.googleapis.com/v1/forecast:lookup';
const $ = (id) => document.getElementById(id);

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** Google sends colours as 0–1 floats and leaves out the zero channels. */
function rgb(color) {
  const c = (v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255);
  return color && typeof color === 'object'
    ? `rgb(${c(color.red)}, ${c(color.green)}, ${c(color.blue)})`
    : '';
}

async function load() {
  const lat = num(dash.props.latitude, 51.5074, -90, 90);
  const lon = num(dash.props.longitude, -0.1278, -180, 180);
  $('place').textContent = String(dash.props.place ?? '').trim() || 'Pollen';
  const url =
    `${API}?key={{secrets.GOOGLE_POLLEN_API_KEY}}&location.latitude=${lat.toFixed(4)}` +
    `&location.longitude=${lon.toFixed(4)}&days=1&plantsDescription=false&languageCode=en`;
  try {
    const res = await dash.fetch(url, { cache: 3600 });
    /** @type {any} */
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const said = String(json?.error?.message ?? '').slice(0, 140);
      throw new Error(`Google answered ${res.status}${said ? `: ${said}` : '.'}`);
    }
    const today = Array.isArray(json?.dailyInfo) ? json.dailyInfo[0] : undefined;
    if (!today) throw new Error('Google has no pollen forecast for this place.');
    say('');
    render(today);
  } catch (err) {
    dash.log('pollen failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach Google (${err.code}).`
        : String(err?.message ?? 'Google sent something unexpected.'),
    );
  }
}

function render(today) {
  const d = today.date;
  $('date').textContent =
    d && Number.isFinite(d.year)
      ? new Date(Date.UTC(d.year, d.month - 1, d.day)).toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        })
      : '';
  const types = Array.isArray(today.pollenTypeInfo) ? today.pollenTypeInfo : [];
  $('types').replaceChildren(
    ...types.map((t) => {
      const li = document.createElement('li');
      const value = Number(t?.indexInfo?.value);
      const has = Number.isFinite(value);
      if (t?.inSeason === false) li.className = 'off';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = String(t?.displayName ?? t?.code ?? '');
      const cat = document.createElement('span');
      cat.className = 'cat';
      cat.textContent = has
        ? `${value} · ${String(t.indexInfo.category ?? '')}`
        : t?.inSeason === false
          ? 'Out of season'
          : 'No data';
      const scale = document.createElement('span');
      scale.className = 'scale';
      scale.setAttribute('role', 'img');
      scale.setAttribute('aria-label', has ? `${value} of 5` : 'no index');
      const fill = rgb(t?.indexInfo?.color) || '#1a1c1f';
      for (let i = 1; i <= 5; i += 1) {
        const s = document.createElement('span');
        if (has && i <= value) s.style.background = fill;
        scale.append(s);
      }
      li.append(name, cat, scale);
      return li;
    }),
  );
  const plants = (Array.isArray(today.plantInfo) ? today.plantInfo : [])
    .filter((p) => Number(p?.indexInfo?.value) > 0)
    .sort((a, b) => Number(b.indexInfo.value) - Number(a.indexInfo.value))
    .slice(0, 4)
    .map((p) => `${String(p.displayName ?? p.code)} ${p.indexInfo.value}`);
  $('plants').textContent = plants.length ? `Highest plants: ${plants.join(' · ')}` : '';
  if (types.length === 0) say('Google sent no pollen types for this place.');
}

dash.refresh(10800, load);
dash.onProps(load);
