// Compares up to five npm packages every hour: a 90-day chart of weekly (rolling 7-day)
// downloads from api.npmjs.org, and each one's latest version from the registry search.
const chart = document.getElementById('chart');
const rows = document.getElementById('rows');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/iu;
const COLORS = ['#1a1c1f', '#6f9a00', '#2456d3', '#c2410c', '#8e44ad'];
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

function ago(time) {
  const days = Math.floor((Date.now() - time) / DAY);
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  if (days < 60) return `${days} d ago`;
  return days < 730 ? `${Math.round(days / 30)} mo ago` : `${Math.round(days / 365)} y ago`;
}

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'npm took too long to answer';
    default:
      return err?.code ? `Could not reach npm (${err.code})` : 'Could not read npm’s answer';
  }
}

const iso = (time) => new Date(time).toISOString().slice(0, 10);

async function downloads(name, start, end) {
  const res = await dash.fetch(`https://api.npmjs.org/downloads/range/${start}:${end}/${name}`, {
    cache: 3600,
  });
  if (!res.ok) return { error: res.status === 404 ? 'not on npm' : `npm answered ${res.status}` };
  /** @type {{ downloads: { day: string, downloads: number }[] }} */
  const data = await res.json();
  return { days: (data.downloads ?? []).map((d) => Number(d.downloads) || 0) };
}

async function latest(name) {
  try {
    const res = await dash.fetch(
      `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(name)}&size=5`,
      { cache: 3600 },
    );
    if (!res.ok) return {};
    /** @type {{ objects: { package: { name: string, version: string, date: string } }[] }} */
    const data = await res.json();
    const hit = (data.objects ?? []).find((o) => o.package?.name === name)?.package;
    return hit ? { version: String(hit.version ?? ''), date: Date.parse(hit.date) } : {};
  } catch {
    return {};
  }
}

/** Rolling 7-day sums: element i is the downloads of days i-6..i. */
function weekly(days) {
  const out = [];
  for (let i = 6; i < days.length; i += 1)
    out.push(days.slice(i - 6, i + 1).reduce((a, b) => a + b, 0));
  return out;
}

function draw(series, log) {
  const values = series.flatMap((s) => s.weeks).filter((v) => v > 0);
  const axis = document.getElementById('axis');
  chart.replaceChildren();
  if (values.length === 0) {
    axis.replaceChildren();
    return;
  }
  const f = log ? (v) => Math.log10(Math.max(v, 1)) : (v) => v;
  const hi = f(Math.max(...values));
  const lo = log ? f(Math.min(...values)) : 0;
  const span = hi - lo || 1;
  const y = (v) => 98 - ((f(v) - lo) / span) * 92;
  for (const g of [0.25, 0.5, 0.75]) {
    const line = document.createElementNS(SVG, 'line');
    line.setAttribute('class', 'grid');
    line.setAttribute('x1', '0');
    line.setAttribute('x2', '300');
    line.setAttribute('y1', String(6 + g * 92));
    line.setAttribute('y2', String(6 + g * 92));
    chart.append(line);
  }
  for (const s of series) {
    if (s.weeks.length < 2) continue;
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('class', 'line');
    path.setAttribute('stroke', s.color);
    path.setAttribute(
      'd',
      s.weeks
        .map(
          (v, i) =>
            `${i ? 'L' : 'M'}${((i / (s.weeks.length - 1)) * 300).toFixed(1)} ${y(v).toFixed(1)}`,
        )
        .join(' '),
    );
    chart.append(path);
  }
  const top = log ? 10 ** hi : hi;
  const bottom = log ? 10 ** lo : 0;
  const labels = [top, log ? 10 ** ((hi + lo) / 2) : top / 2, bottom].map((v) => {
    const span = document.createElement('span');
    span.textContent = compact.format(v);
    return span;
  });
  axis.replaceChildren(...labels);
  chart.setAttribute(
    'aria-label',
    `Weekly downloads over 90 days: ${series
      .filter((s) => s.weeks.length)
      .map(
        (s) =>
          `${s.name} from ${full.format(s.weeks[0])} to ${full.format(s.weeks[s.weeks.length - 1])}`,
      )
      .join('; ')}`,
  );
}

function cell(text, className) {
  const td = document.createElement('td');
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

function table(series) {
  rows.replaceChildren(
    ...series.map((s) => {
      const tr = document.createElement('tr');
      const name = document.createElement('td');
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = s.color;
      name.append(swatch, s.name);
      name.title = s.name;
      tr.append(name);
      if (s.error) {
        const td = cell(s.error, 'muted');
        td.colSpan = 3;
        tr.append(td);
        return tr;
      }
      const now = s.weeks[s.weeks.length - 1] ?? 0;
      const then = s.weeks[s.weeks.length - 29] ?? 0;
      const pct = then > 0 ? Math.round(((now - then) / then) * 1000) / 10 : NaN;
      tr.append(
        cell(compact.format(now)),
        Number.isFinite(pct)
          ? cell(`${pct >= 0 ? '+' : ''}${pct}%`, pct >= 0 ? 'up' : 'down')
          : cell('–', 'muted'),
        cell(
          s.version ? `${s.version}${Number.isFinite(s.date) ? ` · ${ago(s.date)}` : ''}` : '–',
          s.version ? '' : 'muted',
        ),
      );
      return tr;
    }),
  );
}

async function load() {
  const names = [
    ...new Set(
      (Array.isArray(dash.props.packages) ? dash.props.packages : [])
        .map((p) => String(p).trim())
        .filter((p) => NAME.test(p)),
    ),
  ].slice(0, 5);
  if (names.length === 0) {
    note.textContent = 'Add npm package names in the pane settings';
    return;
  }
  // npm counts whole UTC days up to yesterday.
  const end = Date.now() - DAY;
  const start = end - 89 * DAY;
  document.getElementById('range').textContent =
    `${dateFormat.format(start)} – ${dateFormat.format(end)}`;
  try {
    const series = await Promise.all(
      names.map(async (name, i) => {
        const [counts, info] = await Promise.all([
          downloads(name, iso(start), iso(end)),
          latest(name),
        ]);
        return {
          name,
          color: COLORS[i],
          weeks: counts.days ? weekly(counts.days) : [],
          error: counts.error,
          ...info,
        };
      }),
    );
    note.textContent = '';
    draw(series, dash.props.scale === 'logarithmic');
    table(series);
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
