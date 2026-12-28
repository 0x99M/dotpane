// Today's RescueTime productivity pulse every 15 minutes: a 0–100 score worked out from the time
// logged at each productivity level, with the split shown as a bar.
const URL_BASE = 'https://www.rescuetime.com/anapi/data';
const AUTH = { authorization: 'Bearer {{secrets.RESCUETIME_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const LEVELS = [
  { level: 2, name: 'Very productive', color: '#3f5800', weight: 100 },
  { level: 1, name: 'Productive', color: '#c9f24d', weight: 75 },
  { level: 0, name: 'Neutral', color: '#c3c8cf', weight: 50 },
  { level: -1, name: 'Distracting', color: '#f4a18f', weight: 25 },
  { level: -2, name: 'Very distracting', color: '#b42318', weight: 0 },
];
const gauge = document.getElementById('gauge');
const total = document.getElementById('total');
const split = document.getElementById('split');
const legend = document.getElementById('legend');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `RescueTime answered ${err.status}; check the API key.`;
  if (err?.status) return `RescueTime answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your RescueTime API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'RescueTime did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach RescueTime (${code}).`
    : 'RescueTime sent an answer the pane could not read.';
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function hours(seconds) {
  const min = Math.round(seconds / 60);
  if (!Number.isFinite(min) || min <= 0) return '0m';
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${pad(min % 60)}m`;
}

function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** Seconds per productivity level, from rows of [rank, seconds, people, level]. */
function byLevel(data) {
  const headers = (data.row_headers ?? []).map((h) => String(h).toLowerCase());
  const t = headers.findIndex((h) => h.startsWith('time spent'));
  const p = headers.findIndex((h) => h.startsWith('productivity'));
  const out = new Map(LEVELS.map((l) => [l.level, 0]));
  for (const row of data.rows ?? []) {
    const level = Number(row[p < 0 ? 3 : p]);
    const seconds = Number(row[t < 0 ? 1 : t]);
    if (out.has(level) && Number.isFinite(seconds)) out.set(level, out.get(level) + seconds);
  }
  return out;
}

function drawGauge(pulse) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const ring = svg('svg', {
    viewBox: '0 0 100 100',
    role: 'img',
    'aria-label': pulse === null ? 'No time logged today' : `Productivity pulse ${pulse} of 100`,
  });
  ring.append(svg('circle', { cx: 50, cy: 50, r, class: 'ring' }));
  if (pulse !== null)
    ring.append(
      svg('circle', {
        cx: 50,
        cy: 50,
        r,
        class: 'fill',
        'stroke-dasharray': `${(c * pulse) / 100} ${c}`,
        transform: 'rotate(-90 50 50)',
      }),
    );
  const label = svg('text', { x: 50, y: 56, 'text-anchor': 'middle', class: 'score' });
  label.textContent = pulse === null ? '–' : String(pulse);
  ring.append(label);
  gauge.replaceChildren(ring);
}

async function load() {
  const day = today();
  try {
    const query = new URLSearchParams({
      format: 'json',
      perspective: 'rank',
      restrict_kind: 'productivity',
      restrict_begin: day,
      restrict_end: day,
    });
    const res = await dash.fetch(`${URL_BASE}?${query}`, { headers: AUTH });
    if (!res.ok) throw Object.assign(new Error('rescuetime'), { status: res.status });
    const levels = byLevel(await res.json());
    const sum = [...levels.values()].reduce((a, b) => a + b, 0);
    const pulse =
      sum > 0
        ? Math.round(LEVELS.reduce((a, l) => a + levels.get(l.level) * l.weight, 0) / sum)
        : null;
    drawGauge(pulse);
    total.textContent = sum > 0 ? `${hours(sum)} logged today` : 'Nothing logged yet today';
    split.replaceChildren(
      ...LEVELS.filter((l) => levels.get(l.level) > 0).map((l) => {
        const part = document.createElement('span');
        part.style.flexGrow = String(levels.get(l.level));
        part.style.background = l.color;
        part.title = `${l.name}: ${hours(levels.get(l.level))}`;
        return part;
      }),
    );
    legend.replaceChildren(
      ...LEVELS.map((l) => {
        const li = document.createElement('li');
        li.style.setProperty('--key', l.color);
        const name = document.createElement('span');
        name.textContent = l.name;
        const time = document.createElement('b');
        time.textContent = hours(levels.get(l.level));
        li.append(name, time);
        return li;
      }),
    );
    say('');
  } catch (err) {
    dash.log('RescueTime call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(900, load);
dash.onProps(load);
