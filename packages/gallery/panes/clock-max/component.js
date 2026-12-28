// Several time zones at once: the time and date in each, its offset from the viewer's own,
// day or night, and a 24-hour band with the working hours. Ticks locally, needs no network.
const list = document.getElementById('cities');
const mine = document.getElementById('mine');
const overlap = document.getElementById('overlap');
let zones = [];
let timer = 0;

/** Minutes east of UTC for `zone` at `date`, from the parts Intl gives. */
function offsetMinutes(zone, date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((asUtc - Math.floor(date.getTime() / 60000) * 60000) / 60000);
}

function label(zone) {
  const last = zone.split('/').pop() ?? zone;
  return last.replaceAll('_', ' ');
}

function difference(minutes) {
  if (minutes === 0) return 'same as you';
  const sign = minutes > 0 ? '+' : '−';
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.abs(minutes) % 60;
  return `${sign}${String(h)}${m === 0 ? '' : `:${String(m).padStart(2, '0')}`} h`;
}

function setZones(props) {
  const list = Array.isArray(props.zones) ? props.zones : [];
  zones = list
    .map((z) => String(z).trim())
    .filter((z) => z !== '')
    .slice(0, 12)
    .map((zone) => {
      try {
        new Intl.DateTimeFormat('en-GB', { timeZone: zone });
        return { zone, ok: true };
      } catch {
        return { zone, ok: false };
      }
    });
  render(props);
}

function render(props = dash.props) {
  clearTimeout(timer);
  const now = new Date();
  const start = clampHour(props.workStart, 9);
  const end = Math.max(start + 1, clampHour(props.workEnd, 17));
  const seconds = props.seconds === true;
  const local = -now.getTimezoneOffset();
  mine.textContent = `You: ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)}`;

  let working = 0;
  list.replaceChildren(
    ...zones.map(({ zone, ok }) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="city"><b></b><span class="meta"></span></span><span class="time"></span><span class="band" aria-hidden="true"><span class="work"></span><span class="now"></span></span>';
      const [name, meta] = li.querySelector('.city').children;
      const time = li.querySelector('.time');
      name.textContent = label(zone);
      if (!ok) {
        meta.textContent = `Unknown time zone “${zone}”`;
        time.textContent = '–';
        return li;
      }
      const offset = offsetMinutes(zone, now);
      const hour = ((now.getUTCHours() * 60 + now.getUTCMinutes() + offset) / 60 + 48) % 24;
      const day = hour >= 7 && hour < 19;
      const atWork = hour >= start && hour < end;
      if (atWork) working += 1;
      li.classList.toggle('night', !day);
      time.textContent = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        ...(seconds ? { second: '2-digit' } : {}),
        hourCycle: 'h23',
      }).format(now);
      const date = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(now);
      meta.textContent = `${date} · ${difference(offset - local)}`;
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = atWork ? 'At work' : day ? 'Day' : 'Night';
      name.after(tag);
      const work = /** @type {HTMLElement} */ (li.querySelector('.work'));
      work.style.left = `${String((start / 24) * 100)}%`;
      work.style.width = `${String(((end - start) / 24) * 100)}%`;
      /** @type {HTMLElement} */ (li.querySelector('.now')).style.left =
        `calc(${String((hour / 24) * 100)}% - 1px)`;
      li.setAttribute(
        'aria-label',
        `${label(zone)}: ${time.textContent}, ${date}, ${atWork ? 'working hours' : day ? 'day' : 'night'}`,
      );
      return li;
    }),
  );
  const valid = zones.filter((z) => z.ok).length;
  overlap.textContent =
    valid === 0
      ? 'Add time zones in the settings.'
      : `${String(working)} of ${String(valid)} ${valid === 1 ? 'city is' : 'cities are'} in working hours (${String(start)}:00–${String(end)}:00).`;
  const step = seconds ? 1000 - (Date.now() % 1000) : 60000 - (Date.now() % 60000);
  timer = setTimeout(() => {
    render();
  }, step);
}

function clampHour(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(24, Math.max(0, Math.round(n))) : fallback;
}

setZones(dash.props);
dash.onProps(setZones);
