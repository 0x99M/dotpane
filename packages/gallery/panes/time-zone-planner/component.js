// The current time in a few cities (IANA time zones from the props), with the day and the
// difference from your own time. It needs no network; a local timer updates it every minute.
const list = document.getElementById('list');
let zones = [];
let hour12 = false;
let timer;
const parts = new Map(); // time zone -> formatter

function formatter(zone) {
  if (!parts.has(zone))
    parts.set(
      zone,
      new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
      }),
    );
  return parts.get(zone);
}

// Wall-clock fields of `date` in `zone`, and the zone's offset from UTC in minutes.
function wall(zone, date) {
  const p = Object.fromEntries(
    formatter(zone)
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  const f = { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute };
  const asUtc = Date.UTC(f.y, f.mo - 1, f.d, f.h, f.mi);
  return { ...f, offset: Math.round((asUtc - Math.floor(date.getTime() / 60000) * 60000) / 60000) };
}

function valid(zone) {
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

const city = (zone) => zone.split('/').pop().replaceAll('_', ' ');

function diffText(min) {
  if (min === 0) return 'Same time';
  const sign = min > 0 ? '+' : '−';
  const a = Math.abs(min);
  return `${sign}${Math.floor(a / 60)} h${a % 60 ? ` ${a % 60}` : ''}`;
}

function clock(h, mi) {
  const mm = String(mi).padStart(2, '0');
  if (!hour12) return `${String(h).padStart(2, '0')}:${mm}`;
  return `${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}

function render() {
  clearTimeout(timer);
  const now = new Date();
  const here = wall(Intl.DateTimeFormat().resolvedOptions().timeZone, now);
  const hereDay = Date.UTC(here.y, here.mo - 1, here.d);
  list.replaceChildren(
    ...zones.map((zone) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="city"></span><span class="time"></span><span class="meta"></span>';
      const [name, time, meta] = li.children;
      name.textContent = city(zone);
      /** @type {HTMLElement} */ (name).title = zone;
      if (!valid(zone)) {
        time.textContent = '--:--';
        meta.textContent = `Unknown time zone "${zone}"`;
        li.className = 'bad';
        return li;
      }
      const w = wall(zone, now);
      const dayDiff = Math.round((Date.UTC(w.y, w.mo - 1, w.d) - hereDay) / 86400000);
      time.textContent = clock(w.h, w.mi);
      const day = dayDiff === 0 ? 'Today' : dayDiff > 0 ? 'Tomorrow' : 'Yesterday';
      meta.textContent = `${day} · ${diffText(w.offset - here.offset)}`;
      li.className = w.h >= 9 && w.h < 18 ? 'work' : w.h >= 7 && w.h < 22 ? 'day' : 'night';
      return li;
    }),
  );
  document.getElementById('empty').hidden = zones.length > 0;
  timer = setTimeout(render, 60000 - (Date.now() % 60000));
}

function settings(props) {
  zones = (Array.isArray(props.zones) ? props.zones : [])
    .map((z) => String(z).trim())
    .filter((z) => z !== '')
    .slice(0, 12);
  hour12 = props.hour12 === true;
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
