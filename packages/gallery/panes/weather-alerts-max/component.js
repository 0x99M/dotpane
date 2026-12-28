// Every active National Weather Service alert for a state or a point: a severity overview
// that filters, a list grouped by severity with live countdowns, and the full alert text.
const LEVELS = ['Extreme', 'Severe', 'Moderate', 'Minor', 'Unknown'];
const list = document.getElementById('list');
const status = document.getElementById('status');
const bar = document.getElementById('bar');
const chips = document.getElementById('chips');
const detail = document.getElementById('detail');

let items = [];
let filter = 'All';
let selected = '';
let loaded = false;
let timer = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function num(value, fallback, lo, hi) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}

function where() {
  if (dash.props.mode === 'A point') {
    const lat = num(dash.props.latitude, 29.7604, -90, 90);
    const lon = num(dash.props.longitude, -95.3698, -180, 180);
    const name =
      String(dash.props.placeName ?? '').trim() || `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
    return { ok: true, name, query: `point=${lat.toFixed(4)},${lon.toFixed(4)}` };
  }
  const code = String(dash.props.state ?? '')
    .trim()
    .toUpperCase();
  return { ok: /^[A-Z]{2}$/.test(code), name: code, query: `area=${code}` };
}

function rank(severity) {
  return LEVELS.indexOf(severity);
}

function endOf(a) {
  return Number.isFinite(a.ends) ? a.ends : a.expires;
}

function parse(json) {
  const features = Array.isArray(json?.features) ? json.features : [];
  return features
    .map((f) => f?.properties ?? {})
    .filter((p) => p.status === 'Actual' && p.messageType !== 'Cancel' && p.event)
    .map((p, i) => ({
      id: String(p.id ?? i),
      event: String(p.event),
      severity: LEVELS.includes(p.severity) ? String(p.severity) : 'Unknown',
      urgency: typeof p.urgency === 'string' ? p.urgency : '',
      certainty: typeof p.certainty === 'string' ? p.certainty : '',
      area: String(p.areaDesc ?? ''),
      sender: String(p.senderName ?? ''),
      headline: String(p.headline ?? ''),
      description: String(p.description ?? ''),
      instruction: String(p.instruction ?? ''),
      onset: Date.parse(p.onset ?? p.effective ?? ''),
      ends: Date.parse(p.ends ?? ''),
      expires: Date.parse(p.expires ?? ''),
    }))
    .sort((a, b) => {
      const ea = endOf(a);
      const eb = endOf(b);
      return (
        rank(a.severity) - rank(b.severity) ||
        (Number.isFinite(ea) ? ea : Infinity) - (Number.isFinite(eb) ? eb : Infinity)
      );
    });
}

/** "ends in 3 h 12 min", kept current by tick(). */
function left(time) {
  if (!Number.isFinite(time)) return 'no end time';
  const min = Math.floor((time - Date.now()) / 60000);
  if (min < 0) return 'ended';
  if (min < 1) return 'ends in under a minute';
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d > 0) return `ends in ${d} d ${h} h`;
  return h > 0 ? `ends in ${h} h ${m} min` : `ends in ${m} min`;
}

function stamp(time) {
  if (!Number.isFinite(time)) return '–';
  return new Date(time).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function tick() {
  clearTimeout(timer);
  for (const node of document.querySelectorAll('[data-end]')) {
    const t = Number(node.getAttribute('data-end'));
    node.textContent = left(Number.isFinite(t) && t > 0 ? t : NaN);
  }
  timer = setTimeout(tick, 30000);
}

function counts() {
  const by = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  for (const a of items) by[a.severity] += 1;
  return by;
}

function drawOverview() {
  const by = counts();
  bar.replaceChildren(
    ...LEVELS.filter((l) => by[l] > 0).map((l) => {
      const seg = el('span', l.toLowerCase());
      seg.style.flex = String(by[l]);
      seg.title = `${l}: ${by[l]}`;
      return seg;
    }),
  );
  bar.setAttribute(
    'aria-label',
    `Alerts by severity: ${LEVELS.map((l) => `${l} ${by[l]}`).join(', ')}`,
  );
  chips.replaceChildren(
    ...['All', ...LEVELS].map((l) => {
      const n = l === 'All' ? items.length : by[l];
      const b = el('button', '', `${l} ${n}`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(filter === l));
      b.disabled = n === 0 && l !== 'All' && filter !== l;
      b.addEventListener('click', () => {
        filter = l;
        dash.storage
          .set('filter', l)
          .catch((err) => dash.log('could not save filter:', err?.code ?? err));
        render();
      });
      return b;
    }),
  );
}

function drawList(shown) {
  const rows = [];
  for (const level of LEVELS) {
    const group = shown.filter((a) => a.severity === level);
    if (group.length === 0) continue;
    rows.push(el('li', 'group', `${level} · ${group.length}`));
    for (const a of group) {
      const li = el('li', 'item');
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-current', String(a.id === selected));
      const dot = el('span', `dot ${level.toLowerCase()}`);
      const time = el('span', 'left', left(endOf(a)));
      time.setAttribute('data-end', String(Number.isFinite(endOf(a)) ? endOf(a) : 0));
      b.append(dot, el('span', 'event', a.event), time, el('span', 'area', a.area));
      b.addEventListener('click', () => {
        selected = a.id;
        render();
      });
      li.append(b);
      rows.push(li);
    }
  }
  list.replaceChildren(...rows);
}

function unwrap(text) {
  return text
    .trim()
    .replace(/\r/g, '')
    .replace(/([^\n])\n(?=[^\n])/g, '$1 ');
}

function drawDetail() {
  const a = items.find((x) => x.id === selected);
  detail.hidden = a === undefined;
  if (a === undefined) return;
  document.getElementById('d-event').textContent = a.event;
  document.getElementById('d-headline').textContent = a.headline;
  const leftEl = document.getElementById('d-left');
  leftEl.textContent = left(endOf(a));
  leftEl.setAttribute('data-end', String(Number.isFinite(endOf(a)) ? endOf(a) : 0));
  const facts = [
    ['Severity', [a.severity, a.urgency, a.certainty].filter(Boolean).join(' · ')],
    ['Onset', stamp(a.onset)],
    ['Ends', stamp(a.ends)],
    ['Message expires', stamp(a.expires)],
    ['Issued by', a.sender || '–'],
    ['Area', a.area || '–'],
  ];
  document
    .getElementById('d-facts')
    .replaceChildren(...facts.flatMap(([k, v]) => [el('dt', '', k), el('dd', '', v)]));
  // NWS text is wrapped at about 70 characters; keep paragraphs, join the wrapped lines.
  const what = unwrap(a.description);
  const todo = unwrap(a.instruction);
  document.getElementById('d-what').textContent = what;
  document.getElementById('d-what-head').hidden = what === '';
  document.getElementById('d-do').textContent = todo;
  document.getElementById('d-do-head').hidden = todo === '';
}

function render() {
  const place = where();
  document.getElementById('title').textContent = place.name
    ? `Weather alerts · ${place.name}`
    : 'Weather alerts';
  drawOverview();
  const shown = filter === 'All' ? items : items.filter((a) => a.severity === filter);
  if (!shown.some((a) => a.id === selected)) selected = shown[0]?.id ?? '';
  if (loaded) {
    status.textContent =
      items.length === 0
        ? `No active alerts for ${place.name}.`
        : shown.length === 0
          ? `No ${filter.toLowerCase()} alerts right now.`
          : '';
  }
  drawList(shown);
  drawDetail();
  tick();
}

function fail(message) {
  items = [];
  loaded = false;
  status.textContent = message;
  render();
}

async function load() {
  const place = where();
  if (!place.ok) return fail('Set a two-letter state code, such as TX, in settings.');
  try {
    const res = await dash.fetch(`https://api.weather.gov/alerts/active?${place.query}`, {
      headers: { accept: 'application/geo+json' },
      cache: 300,
    });
    if (res.status === 400)
      return fail(`The Weather Service does not cover “${place.name}”. Check the settings.`);
    if (!res.ok) return fail(`The Weather Service answered ${res.status}. Trying again soon.`);
    items = parse(await res.json());
    loaded = true;
    document.getElementById('updated').textContent = `Updated ${new Date().toLocaleTimeString(
      'en-US',
      { hour: 'numeric', minute: '2-digit' },
    )}`;
    render();
  } catch (err) {
    dash.log('Weather Service call failed:', err?.code ?? err);
    if (!loaded) fail('Could not reach the Weather Service.');
  }
}

async function start() {
  try {
    const saved = await dash.storage.get('filter');
    if (typeof saved === 'string' && (saved === 'All' || LEVELS.includes(saved))) filter = saved;
  } catch (err) {
    dash.log('could not read filter:', err?.code ?? err);
  }
  render();
  dash.refresh(600, load);
}

dash.onProps(() => {
  selected = '';
  void load();
});
void start();
