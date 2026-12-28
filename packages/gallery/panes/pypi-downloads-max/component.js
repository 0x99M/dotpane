// Shows a PyPI package's daily downloads over 180 days and the last 30 days by Python version and
// operating system, from pypistats.org. Data changes daily; it asks every 12 hours, cached 1 hour.
const chart = document.getElementById('chart');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const NAME = /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/iu;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'PyPI Stats took too long to answer';
    default:
      return err?.code
        ? `Could not reach PyPI Stats (${err.code})`
        : 'Could not read PyPI Stats’ answer';
  }
}

async function get(name, what) {
  const res = await dash.fetch(`https://pypistats.org/api/packages/${name}/${what}`, {
    cache: 3600,
  });
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  /** @type {{ data: { category: string, date: string, downloads: number }[] }} */
  const body = await res.json();
  return body.data ?? [];
}

/** Daily totals in date order. */
function byDate(rows) {
  const days = new Map();
  for (const r of rows) days.set(r.date, (days.get(r.date) ?? 0) + (Number(r.downloads) || 0));
  return [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

function drawChart(days) {
  chart.replaceChildren();
  const values = days.map(([, v]) => v);
  if (values.length < 2) return;
  const high = Math.max(...values, 1);
  const width = 300 / values.length;
  const y = (v) => 100 - (v / high) * 94;
  for (const [i, v] of values.entries()) {
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('class', 'day');
    rect.setAttribute('x', (i * width).toFixed(2));
    rect.setAttribute('y', y(v).toFixed(2));
    rect.setAttribute('width', Math.max(width - 0.3, 0.3).toFixed(2));
    rect.setAttribute('height', (100 - y(v)).toFixed(2));
    chart.append(rect);
  }
  const avg = values.map((_, i) => {
    const window = values.slice(Math.max(0, i - 6), i + 1);
    return window.reduce((a, b) => a + b, 0) / window.length;
  });
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('class', 'avg');
  path.setAttribute(
    'd',
    avg
      .map((v, i) => `${i ? 'L' : 'M'}${((i + 0.5) * width).toFixed(1)} ${y(v).toFixed(1)}`)
      .join(' '),
  );
  chart.append(path);
  chart.setAttribute(
    'aria-label',
    `Downloads per day from ${days[0][0]} to ${days[days.length - 1][0]}: 7-day average from ${full.format(Math.round(avg[0]))} to ${full.format(Math.round(avg[avg.length - 1]))}`,
  );
}

/** Adds up the last 30 days per category; small ones are folded into "Other". */
function split(rows, id, label) {
  const dates = [...new Set(rows.map((r) => r.date))].sort().slice(-30);
  const recent = new Set(dates);
  const sums = new Map();
  for (const r of rows) {
    if (!recent.has(r.date)) continue;
    const key = r.category === 'null' || r.category == null ? 'Unknown' : label(String(r.category));
    sums.set(key, (sums.get(key) ?? 0) + (Number(r.downloads) || 0));
  }
  const total = [...sums.values()].reduce((a, b) => a + b, 0) || 1;
  let sorted = [...sums].sort((a, b) => b[1] - a[1]);
  if (sorted.length > 6) {
    const rest = sorted.slice(5).reduce((a, [, v]) => a + v, 0);
    sorted = [...sorted.slice(0, 5), ['Other', rest]];
  }
  document.getElementById(id).replaceChildren(
    ...sorted.map(([name, v]) => {
      const li = document.createElement('li');
      const nameEl = document.createElement('span');
      nameEl.className = 'label';
      nameEl.textContent = name;
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = 'fill';
      const share = (v / total) * 100;
      fill.style.width = `${Math.max(share, 0.5).toFixed(1)}%`;
      track.append(fill);
      const pct = document.createElement('span');
      pct.className = 'pct';
      pct.textContent = share < 1 ? '<1%' : `${Math.round(share)}%`;
      li.title = `${name}: ${full.format(v)}`;
      li.append(nameEl, track, pct);
      return li;
    }),
  );
}

async function load() {
  const raw = String(dash.props.package ?? '').trim();
  document.getElementById('name').textContent = raw || 'PyPI';
  if (!NAME.test(raw)) {
    note.textContent = 'Set a PyPI package name in the pane settings';
    return;
  }
  const name = raw.toLowerCase().replace(/[-_.]+/gu, '-');
  try {
    const [overall, versions, systems] = await Promise.all([
      get(name, 'overall?mirrors=false'),
      get(name, 'python_minor'),
      get(name, 'system'),
    ]);
    const days = byDate(overall.filter((r) => r.category === 'without_mirrors'));
    const values = days.map(([, v]) => v);
    const last30 = values.slice(-30).reduce((a, b) => a + b, 0);
    const prev30 = values.slice(-60, -30).reduce((a, b) => a + b, 0);
    const month = document.getElementById('month');
    month.textContent = compact.format(last30);
    month.title = full.format(last30);
    const change = document.getElementById('change');
    change.replaceChildren('downloads in the last 30 days');
    if (prev30 > 0) {
      const pct = Math.round(((last30 - prev30) / prev30) * 1000) / 10;
      const span = document.createElement('span');
      span.className = pct >= 0 ? 'up' : 'down';
      span.textContent = `${pct >= 0 ? '+' : ''}${pct}%`;
      change.append(' · ', span, ' on the 30 before');
    }
    document.getElementById('range').textContent = `Last ${days.length} days`;
    drawChart(days);
    split(versions, 'versions', (v) => v);
    split(systems, 'systems', (s) => (s === 'Darwin' ? 'macOS' : s === 'other' ? 'Other' : s));
    note.textContent = '';
  } catch (err) {
    if (err.status === 404) note.textContent = 'PyPI Stats has no package by that name';
    else if (err.status === 429) note.textContent = 'PyPI Stats is busy — trying again later';
    else if (err.status) note.textContent = `PyPI Stats answered ${err.status}`;
    else note.textContent = failure(err);
  }
}

dash.refresh(43_200, load);
dash.onProps(load);
