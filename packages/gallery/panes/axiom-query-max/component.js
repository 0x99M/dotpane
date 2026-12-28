// Every 10 minutes runs up to four of your APL queries on your Axiom edge region and shows each as a
// card with a sparkline; the open card gets a bigger chart (one line per group) or a table of rows.
const HOSTS = {
  'US East 1 (AWS)': 'us-east-1.aws.edge.axiom.co',
  'EU Central 1 (AWS)': 'eu-central-1.aws.edge.axiom.co',
};
const RANGES = {
  'Last hour': ['now-1h', '1 h'],
  'Last 6 hours': ['now-6h', '6 h'],
  'Last 24 hours': ['now-24h', '24 h'],
  'Last 7 days': ['now-7d', '7 d'],
};
const LINES = ['#1a1c1f', '#7fa31a', '#6d9bff', '#c4320a', '#a0a6b0'];
const SVG = 'http://www.w3.org/2000/svg';
const NUMERIC = /int|float|long|double|real|decimal|number/u;

const msg = document.getElementById('msg');
const view = document.getElementById('view');
let range = '';
let results = [];
let open = 0;
let mode = 'chart';
let seq = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function fmt(n) {
  if (!Number.isFinite(n)) return '–';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function when(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseQueries() {
  const list = Array.isArray(dash.props.queries) ? dash.props.queries : [];
  return list
    .map((line) => String(line ?? '').trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((line, i) => {
      const cut = line.indexOf(': ');
      const head = cut > 0 ? line.slice(0, cut) : '';
      if (head && head.length <= 40 && !/[[\]'"|()]/u.test(head))
        return { label: head.trim(), apl: line.slice(cut + 2).trim() };
      return { label: `Query ${i + 1}`, apl: line };
    });
}

// Reads a tabular APL result: fields, rows, and (when there is a time and a number column) series
// keyed by the first text column, or one series when there is none.
function analyse(data) {
  const table = Array.isArray(data?.tables) ? data.tables[0] : null;
  const fields = (Array.isArray(table?.fields) ? table.fields : []).map((f) => ({
    name: String(f?.name ?? ''),
    type: String(f?.type ?? ''),
    agg: String(f?.agg?.name ?? ''),
  }));
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  const count = Math.max(0, ...columns.map((c) => (Array.isArray(c) ? c.length : 0)));
  const rows = [];
  for (let i = 0; i < count; i += 1)
    rows.push(fields.map((_, j) => (Array.isArray(columns[j]) ? columns[j][i] : null)));
  let t = fields.findIndex((f) => f.name === '_time');
  if (t < 0) t = fields.findIndex((f) => f.type === 'datetime');
  const v = fields.findIndex((f, i) => i !== t && NUMERIC.test(f.type));
  const g = fields.findIndex((f, i) => i !== t && i !== v && f.type === 'string');
  const out = { fields, rows, t, v, series: [], additive: true, valueName: '' };
  if (v < 0) return out;
  out.valueName = fields[v].name;
  out.additive = !fields[v].agg || /count|sum/u.test(fields[v].agg);
  if (t < 0) return out;
  const groups = new Map();
  for (const row of rows) {
    const ms = Date.parse(String(row[t]));
    const n = Number(row[v]);
    if (!Number.isFinite(ms) || !Number.isFinite(n)) continue;
    const key = g >= 0 ? String(row[g] ?? '(empty)') : out.valueName;
    if (!groups.has(key)) groups.set(key, new Map());
    const m = groups.get(key);
    m.set(ms, (m.get(ms) ?? 0) + n);
  }
  out.series = [...groups.entries()]
    .map(([name, m]) => {
      const points = [...m.entries()].sort((a, b) => a[0] - b[0]);
      return { name, points, total: points.reduce((s, p) => s + p[1], 0) };
    })
    .sort((a, b) => b.total - a.total);
  return out;
}

// One series summed over all groups, for the card value and sparkline.
function combined(a) {
  const m = new Map();
  for (const s of a.series) for (const [ms, n] of s.points) m.set(ms, (m.get(ms) ?? 0) + n);
  return [...m.entries()].sort((x, y) => x[0] - y[0]);
}

function bars(points, h, label) {
  const w = 300;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${w} ${h}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': label,
  });
  const max = Math.max(1, ...points.map((p) => p[1]));
  const step = w / Math.max(1, points.length);
  svg.append(svgEl('line', { class: 'base', x1: 0, x2: w, y1: h - 0.5, y2: h - 0.5 }));
  points.forEach(([ms, n], i) => {
    const bh = Math.max(n > 0 ? 1 : 0, (Math.max(0, n) / max) * (h - 3));
    const rect = svgEl('rect', {
      x: i * step + step * 0.12,
      width: Math.max(0.6, step * 0.76),
      y: h - bh,
      height: bh,
    });
    if (i === points.length - 1) rect.setAttribute('class', 'last');
    const tip = svgEl('title', {});
    tip.textContent = `${when(ms)}: ${fmt(n)}`;
    rect.append(tip);
    svg.append(rect);
  });
  return svg;
}

function lines(series, label) {
  const w = 300;
  const h = 100;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${w} ${h}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': label,
  });
  const all = series.flatMap((s) => s.points);
  const t0 = Math.min(...all.map((p) => p[0]));
  const t1 = Math.max(...all.map((p) => p[0]));
  const max = Math.max(1, ...all.map((p) => p[1]));
  svg.append(svgEl('line', { class: 'base', x1: 0, x2: w, y1: h - 0.5, y2: h - 0.5 }));
  series.forEach((s, i) => {
    const pts = s.points
      .map(([ms, n]) => {
        const x = t1 > t0 ? ((ms - t0) / (t1 - t0)) * w : w / 2;
        return `${x.toFixed(1)},${(h - 2 - (Math.max(0, n) / max) * (h - 6)).toFixed(1)}`;
      })
      .join(' ');
    const line = svgEl('polyline', { points: pts, stroke: LINES[i % LINES.length] });
    const tip = svgEl('title', {});
    tip.textContent = `${s.name}: ${fmt(s.total)}`;
    line.append(tip);
    svg.append(line);
  });
  return svg;
}

function headline(a) {
  if (a.series.length) {
    const pts = combined(a);
    const value = a.additive ? pts.reduce((s, p) => s + p[1], 0) : (pts.at(-1)?.[1] ?? NaN);
    return [fmt(value), a.additive ? `total, ${range}` : `${a.valueName}, latest`];
  }
  if (a.v >= 0 && a.rows.length)
    return [fmt(Number(a.rows[0][a.v])), `${a.valueName}, top row of ${a.rows.length}`];
  return [String(a.rows.length), a.rows.length === 1 ? 'row' : 'rows'];
}

function renderCards(queries) {
  document.getElementById('cards').replaceChildren(
    ...queries.map((q, i) => {
      const r = results[i];
      const card = el('button', 'card');
      card.type = 'button';
      card.setAttribute('aria-pressed', String(i === open));
      card.title = q.apl;
      card.addEventListener('click', () => {
        open = i;
        renderCards(queries);
        renderDetail(queries);
      });
      card.append(el('span', 'label', q.label));
      if (!r) {
        card.append(el('span', 'value', '…'), el('span', 'sub', 'loading'));
        return card;
      }
      if (r.error) {
        card.append(el('span', 'value', '!'), el('span', 'sub', r.error));
        return card;
      }
      const [value, sub] = headline(r.a);
      card.append(el('span', 'value', value));
      const pts = combined(r.a);
      card.append(pts.length > 1 ? bars(pts, 28, `${q.label} sparkline`) : el('span', 'sub', sub));
      if (pts.length > 1) card.title = `${q.label}: ${sub}\n${q.apl}`;
      return card;
    }),
  );
}

function cell(value, field) {
  if (value === null || value === undefined) return '';
  if (field.type === 'datetime') return when(Date.parse(String(value))) || String(value);
  if (typeof value === 'number') return fmt(value);
  if (typeof value === 'object') return JSON.stringify(value).slice(0, 200);
  return String(value);
}

function table(a) {
  if (a.rows.length === 0) return el('p', 'msg', 'The query returned no rows.');
  const t = el('table');
  const head = el('tr');
  for (const f of a.fields) head.append(el('th', '', f.name));
  const thead = el('thead');
  thead.append(head);
  t.append(thead);
  const body = el('tbody');
  const rows = a.t >= 0 ? [...a.rows].reverse() : a.rows;
  for (const row of rows.slice(0, 200)) {
    const tr = el('tr');
    a.fields.forEach((f, j) =>
      tr.append(el('td', NUMERIC.test(f.type) ? 'num' : '', cell(row[j], f))),
    );
    body.append(tr);
  }
  t.append(body);
  return t;
}

function renderDetail(queries) {
  const q = queries[open];
  const r = results[open];
  const legend = document.getElementById('legend');
  legend.replaceChildren();
  document.getElementById('detail-title').textContent = q ? q.label : '';
  if (!q) return view.replaceChildren(el('p', 'msg', 'Add an APL query in settings.'));
  if (!r) return view.replaceChildren(el('p', 'msg', 'Loading…'));
  if (r.error) return view.replaceChildren(el('p', 'msg', r.error));
  const a = r.a;
  if (mode === 'table' || a.series.length === 0) {
    if (mode === 'chart' && a.series.length === 0 && a.rows.length)
      legend.append(el('span', '', 'No time column, so this query shows as a table.'));
    return view.replaceChildren(table(a));
  }
  if (a.series.length === 1) {
    const pts = a.series[0].points;
    const peak = pts.reduce((b, p) => (!b || p[1] > b[1] ? p : b), null);
    legend.append(
      el('span', '', `${when(pts[0]?.[0])} to ${when(pts.at(-1)?.[0])}`),
      el('span', '', peak ? `peak ${fmt(peak[1])} at ${when(peak[0])}` : ''),
    );
    return view.replaceChildren(bars(pts, 100, `${q.label}, ${a.valueName} per time bucket`));
  }
  const top = a.series.slice(0, LINES.length);
  top.forEach((s, i) => {
    const item = el('span');
    const sw = el('span', 'swatch');
    sw.style.background = LINES[i];
    item.append(sw, `${s.name} ${a.additive ? fmt(s.total) : ''}`.trim());
    legend.append(item);
  });
  if (a.series.length > top.length)
    legend.append(el('span', '', `+${a.series.length - top.length} more in Table`));
  view.replaceChildren(lines(top, `${q.label}, ${a.valueName} over time by group`));
}

function renderRanges() {
  document.getElementById('ranges').replaceChildren(
    ...Object.entries(RANGES).map(([name, [, short]]) => {
      const b = el('button', '', short);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(name === range));
      b.setAttribute('aria-label', name);
      b.addEventListener('click', () => {
        if (name === range) return;
        range = name;
        load();
      });
      return b;
    }),
  );
}

async function run(host, q) {
  try {
    const res = await dash.fetch(`https://${host}/v1/query/_apl?format=tabular`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.AXIOM_TOKEN}}',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ apl: q.apl, startTime: RANGES[range][0], endTime: 'now' }),
    });
    if (res.status === 401 || res.status === 403)
      return { error: `Axiom answered ${res.status}. Check the token and its dataset access.` };
    if (res.status === 429) return { error: 'Axiom says the query budget is used up for now.' };
    if (!res.ok) {
      const body = /** @type {any} */ (await res.json().catch(() => null));
      const why = typeof body?.message === 'string' ? `: ${body.message.slice(0, 160)}` : '.';
      return { error: `Axiom answered ${res.status}${why}` };
    }
    return { a: analyse(/** @type {any} */ (await res.json())) };
  } catch (err) {
    dash.log('Axiom call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return { error: 'Add your Axiom API token.' };
    return { error: `Could not reach Axiom (${String(err.code ?? 'bad answer')}).` };
  }
}

async function load() {
  msg.hidden = true;
  if (!RANGES[range])
    range = RANGES[String(dash.props.range)] ? String(dash.props.range) : 'Last 24 hours';
  renderRanges();
  const queries = parseQueries();
  if (queries.length === 0) {
    results = [];
    renderCards(queries);
    renderDetail(queries);
    return show('Add an APL query in settings, written as Label: APL.');
  }
  if (open >= queries.length) open = 0;
  const host = HOSTS[String(dash.props.region)] ?? HOSTS['US East 1 (AWS)'];
  const mine = (seq += 1);
  const next = await Promise.all(queries.map((q) => run(host, q)));
  if (mine !== seq) return;
  results = next;
  renderCards(queries);
  renderDetail(queries);
  if (results.every((r) => r.error) && results[0]) show(results[0].error);
}

for (const button of document.querySelectorAll('[data-view]'))
  button.addEventListener('click', () => {
    mode = /** @type {HTMLElement} */ (button).dataset.view ?? 'chart';
    for (const b of document.querySelectorAll('[data-view]'))
      b.setAttribute('aria-selected', String(b === button));
    renderDetail(parseQueries());
  });

dash.refresh(600, load);
dash.onProps(() => {
  range = '';
  load();
});
