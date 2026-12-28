// Lists the National Weather Service alerts in effect for a US state every 10 minutes,
// the most severe first, with the area each one covers and when it ends.
const list = document.getElementById('list');
const count = document.getElementById('count');
const title = document.getElementById('title');
const status = document.getElementById('status');

const LEVELS = ['Extreme', 'Severe', 'Moderate', 'Minor', 'Unknown'];

function rank(severity) {
  const i = LEVELS.indexOf(severity);
  return i === -1 ? LEVELS.length - 1 : i;
}

function state() {
  return String(dash.props.state ?? '')
    .trim()
    .toUpperCase();
}

function until(time) {
  if (!Number.isFinite(time)) return '';
  const left = time - Date.now();
  if (left <= 0) return 'ending now';
  const min = Math.round(left / 60000);
  if (min < 60) return `ends in ${Math.max(min, 1)} min`;
  if (min < 1440) return `ends in ${Math.round(min / 60)} h`;
  const day = new Date(time).toLocaleString('en-US', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
  return `until ${day}`;
}

function alerts(json) {
  const features = Array.isArray(json?.features) ? json.features : [];
  return features
    .map((f) => f?.properties ?? {})
    .filter((p) => p.status === 'Actual' && p.messageType !== 'Cancel' && p.event)
    .map((p) => ({
      event: String(p.event),
      severity: LEVELS.includes(p.severity) ? String(p.severity) : 'Unknown',
      area: String(p.areaDesc ?? ''),
      end: Date.parse(p.ends ?? p.expires ?? ''),
    }))
    .sort(
      (a, b) =>
        rank(a.severity) - rank(b.severity) ||
        (Number.isFinite(a.end) ? a.end : Infinity) - (Number.isFinite(b.end) ? b.end : Infinity),
    );
}

function show(message) {
  list.replaceChildren();
  count.textContent = '';
  status.textContent = message;
}

async function load() {
  const code = state();
  title.textContent = code ? `Weather alerts · ${code}` : 'Weather alerts';
  if (!/^[A-Z]{2}$/.test(code)) {
    show('Set a two-letter state code, such as TX, in settings.');
    return;
  }
  try {
    const res = await dash.fetch(`https://api.weather.gov/alerts/active?area=${code}`, {
      headers: { accept: 'application/geo+json' },
      cache: 300,
    });
    if (res.status === 400) return show(`The Weather Service does not know “${code}”.`);
    if (!res.ok) return show(`The Weather Service answered ${res.status}. Trying again soon.`);
    const items = alerts(await res.json());
    count.textContent = items.length === 1 ? '1 alert' : `${items.length} alerts`;
    status.textContent = items.length === 0 ? `No active alerts for ${code}.` : '';
    list.replaceChildren(
      ...items.map((a) => {
        const li = document.createElement('li');
        li.innerHTML =
          '<span class="event"></span><span class="level"></span><span class="meta"></span>';
        const [event, level, meta] = li.children;
        event.textContent = a.event;
        level.textContent = a.severity;
        level.classList.add(a.severity.toLowerCase());
        meta.textContent = [until(a.end), a.area].filter(Boolean).join(' · ');
        return li;
      }),
    );
  } catch (err) {
    dash.log('Weather Service call failed:', err?.code ?? err);
    show('Could not reach the Weather Service.');
  }
}

dash.refresh(600, load);
dash.onProps(load);
