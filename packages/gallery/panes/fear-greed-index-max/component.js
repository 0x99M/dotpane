// Asks alternative.me once an hour (keyless, cached an hour) for the last 90 days of the
// Crypto Fear & Greed Index; draws today's value on a gauge, compares it with earlier days and
// charts 30 or 90 days. The chosen period is kept in dash.storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const BANDS = [
  [0, 25, '#b3261e'],
  [25, 47, '#e8a29a'],
  [47, 55, '#e4e7eb'],
  [55, 76, '#e3f7a8'],
  [76, 100, '#c9f24d'],
];
const periodButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('button[data-days]')
);
let days = 30;
let history = [];

const point = (v, r = 48) => {
  const a = Math.PI * (1 - v / 100);
  return `${(60 + r * Math.cos(a)).toFixed(2)} ${(62 - r * Math.sin(a)).toFixed(2)}`;
};

function drawArcs() {
  $('arcs').replaceChildren(
    ...BANDS.map(([from, to, colour]) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', `M${point(from)} A48 48 0 0 1 ${point(to)}`);
      path.setAttribute('stroke', String(colour));
      return path;
    }),
  );
}

function drawGauge(today) {
  $('value').textContent = String(today.value);
  $('label').textContent = today.label;
  $('needle').style.transform = `rotate(${((today.value - 50) * 1.8).toFixed(1)}deg)`;
  $('gauge').setAttribute(
    'aria-label',
    `Fear and greed index ${today.value} of 100: ${today.label}`,
  );
}

function drawCompare() {
  const rows = [
    ['Yesterday', 1],
    ['Last week', 7],
    ['Last month', 30],
    ['90 days ago', 89],
  ];
  const now = history[0].value;
  $('compare').replaceChildren(
    ...rows.flatMap(([name, i]) => {
      const day = history[i];
      if (!day) return [];
      const dt = document.createElement('dt');
      dt.textContent = String(name);
      const dd = document.createElement('dd');
      const diff = now - day.value;
      dd.textContent = `${day.value} ${day.label} (${diff === 0 ? '±0' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)}`})`;
      return [dt, dd];
    }),
  );
}

function drawChart() {
  const span = history.slice(0, days).reverse();
  for (const b of periodButtons)
    b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days));
  if (span.length < 2) return;
  const xy = span.map(
    (d, i) => `${((i / (span.length - 1)) * 300).toFixed(1)} ${(100 - d.value).toFixed(1)}`,
  );
  $('line').setAttribute('d', `M${xy.join(' L')}`);
  $('area').setAttribute('d', `M0 100 L${xy.join(' L')} L300 100 Z`);
  const values = span.map((d) => d.value);
  const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  const text = `Average ${avg} · low ${Math.min(...values)} · high ${Math.max(...values)}`;
  $('summary').textContent = text;
  $('chart').setAttribute(
    'aria-label',
    `Fear and greed over the last ${span.length} days. ${text}`,
  );
  $('from').textContent = new Date(span[0].time * 1000).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
}

for (const b of periodButtons)
  b.addEventListener('click', () => {
    days = Number(b.dataset.days) === 90 ? 90 : 30;
    drawChart();
    dash.storage.set('days', days).catch((err) => dash.log('could not save:', err.code ?? err));
  });

async function load() {
  try {
    const res = await dash.fetch('https://api.alternative.me/fng/?limit=90', { cache: 3600 });
    if (!res.ok)
      throw Object.assign(new Error(`alternative.me answered ${res.status}`), {
        status: res.status,
      });
    /** @type {{ data: { value: string, value_classification: string, timestamp: string }[] }} */
    const body = await res.json();
    history = (Array.isArray(body.data) ? body.data : [])
      .map((d) => ({
        value: Number(d.value),
        label: String(d.value_classification ?? ''),
        time: Number(d.timestamp),
      }))
      .filter((d) => Number.isFinite(d.value) && Number.isFinite(d.time));
    if (history.length === 0) throw new Error('no index in the answer');
    drawGauge(history[0]);
    drawCompare();
    drawChart();
    const next = history[0].time + 86400 - Date.now() / 1000;
    $('next').textContent =
      next > 0
        ? `Next update in ${Math.floor(next / 3600)} h ${Math.round((next % 3600) / 60)} min`
        : 'Next update due soon';
    $('message').hidden = true;
  } catch (err) {
    $('message').textContent = err.status
      ? `${err.message} — the pane tries again soon.`
      : 'Could not reach alternative.me — the pane tries again soon.';
    $('message').hidden = false;
    dash.log('alternative.me call failed:', err.code ?? err);
  }
}

async function start() {
  drawArcs();
  try {
    if ((await dash.storage.get('days')) === 90) days = 90;
  } catch (err) {
    dash.log('could not read storage:', err.code ?? err);
  }
  dash.refresh(3600, load);
}

start();
