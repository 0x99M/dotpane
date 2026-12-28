// Lists the next close approaches of asteroids and comets to Earth (NASA JPL close-approach
// API, no key) with date, distance in lunar distances and km, speed and an estimated size.
const LD_AU = 0.00256955529;
const AU_KM = 149597870.7;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const list = document.getElementById('list');
const note = document.getElementById('note');
const count = document.getElementById('count');

/** JPL dates look like "2026-Nov-16 05:26" (TDB, within a minute of UTC). */
function parseDate(text) {
  const m = /^(\d{4})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(text ?? ''));
  if (m) {
    const month = MONTHS.indexOf(m[2]);
    if (month >= 0) return Date.UTC(Number(m[1]), month, Number(m[3]), Number(m[4]), Number(m[5]));
  }
  return Date.parse(String(text ?? ''));
}

/** Rows as objects, by the field names JPL sends. */
function rows(json) {
  const fields = Array.isArray(json?.fields) ? json.fields.map(String) : [];
  const data = Array.isArray(json?.data) ? json.data : [];
  const at = (row, name) => (fields.indexOf(name) >= 0 ? row[fields.indexOf(name)] : null);
  return data
    .filter((row) => Array.isArray(row))
    .map((row) => ({
      name: String(at(row, 'fullname') ?? at(row, 'des') ?? '').trim() || 'Unnamed object',
      time: parseDate(at(row, 'cd')),
      au: Number(at(row, 'dist')),
      speed: Number(at(row, 'v_rel')),
      h: at(row, 'h') === null ? NaN : Number(at(row, 'h')),
      diameter: at(row, 'diameter') === null ? NaN : Number(at(row, 'diameter')),
    }))
    .filter((r) => Number.isFinite(r.time) && Number.isFinite(r.au));
}

function size(r) {
  if (Number.isFinite(r.diameter) && r.diameter > 0) return metres(r.diameter * 1000);
  if (!Number.isFinite(r.h)) return 'size unknown';
  const d = (p) => (1329 / Math.sqrt(p)) * 10 ** (-r.h / 5) * 1000;
  return `${metres(d(0.25))}–${metres(d(0.05))}`;
}

function metres(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km`;
  return `${m >= 100 ? Math.round(m / 10) * 10 : Math.max(1, Math.round(m))} m`;
}

function maxLunar() {
  const n = parseInt(String(dash.props.maxLunar ?? ''), 10);
  return [1, 5, 19].includes(n) ? n : 19;
}

function when(time) {
  const days = (time - Date.now()) / 86400000;
  const date = new Date(time).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  if (days < 0) return `${date} UTC · passed`;
  if (days < 1) return `${date} UTC · in ${Math.max(1, Math.round(days * 24))} h`;
  return `${date} UTC · in ${Math.round(days)} d`;
}

async function load() {
  try {
    const res = await dash.fetch(
      'https://ssd-api.jpl.nasa.gov/cad.api?date-min=now&date-max=%2B60&dist-max=0.05&sort=date&diameter=true&fullname=true',
      { cache: 3600 },
    );
    if (!res.ok) {
      note.textContent = `JPL answered ${res.status}. Trying again in an hour.`;
      return;
    }
    const limit = maxLunar();
    const shown = rows(await res.json()).filter(
      (r) => r.au / LD_AU <= limit && r.time > Date.now() - 3600000,
    );
    count.textContent = `${shown.length} in 60 days`;
    note.textContent =
      shown.length === 0 ? `Nothing passes closer than ${limit} lunar distances in 60 days.` : '';
    list.replaceChildren(
      ...shown.map((r) => {
        const li = document.createElement('li');
        li.innerHTML =
          '<span class="name"></span><span class="ld"></span><span class="meta"></span>';
        const [name, ld, meta] = li.children;
        const lunar = r.au / LD_AU;
        name.textContent = r.name;
        ld.textContent = `${lunar < 10 ? lunar.toFixed(1) : Math.round(lunar)} LD`;
        ld.classList.toggle('inside', lunar <= 1);
        const parts = [when(r.time), `${Math.round(r.au * AU_KM).toLocaleString('en-US')} km`];
        if (Number.isFinite(r.speed)) parts.push(`${r.speed.toFixed(1)} km/s`);
        parts.push(size(r));
        meta.textContent = parts.join(' · ');
        return li;
      }),
    );
  } catch (err) {
    dash.log('JPL call failed:', err?.code ?? err);
    note.textContent = 'Could not reach NASA JPL.';
  }
}

dash.refresh(3600, load);
dash.onProps(load);
