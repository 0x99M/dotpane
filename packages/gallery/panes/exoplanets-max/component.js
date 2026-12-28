// An exoplanet census from the NASA Exoplanet Archive's keyless TAP service, every 6 hours: four
// small ADQL queries (counts by year and method, recent discoveries, temperate small planets,
// planets within 10 parsecs) drawn as a stacked chart and three lists.
const TAP = 'https://exoplanetarchive.ipac.caltech.edu/TAP/sync?format=json&query=';
const SVG = 'http://www.w3.org/2000/svg';
const COLS =
  'pl_name,hostname,disc_year,disc_pubdate,discoverymethod,pl_rade,pl_bmasse,pl_orbper,pl_eqt,sy_dist,st_spectype';
const METHODS = [
  { key: 'Transit', fill: '#c9f24d' },
  { key: 'Radial Velocity', fill: '#1a1c1f' },
  { key: 'Microlensing', fill: '#3f5800' },
  { key: 'Imaging', fill: '#e3f7a8' },
  { key: 'Other', fill: '#9aa1ab' },
];
const NOTES = {
  new: 'Newest first, by the date the discovery was published.',
  temperate:
    'Planets under 2.5 Earth radii with an equilibrium temperature of 175–320 K, nearest first. Equilibrium temperature ignores any atmosphere.',
  near: 'Planets of stars within 10 parsecs (32.6 light years), nearest first.',
};

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const list = $('list');
const chart = $('chart');
const status = $('status');

let tab = 'new';
let pick = '';
/** @type {any} */
let data = { counts: [], new: [], temperate: [], near: [] };

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
const methodOf = (m) => (METHODS.some((x) => x.key === m) ? m : 'Other');

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'The archive took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

async function query(adql) {
  const res = await dash.fetch(`${TAP}${encodeURIComponent(adql)}`, { cache: 3600 });
  if (!res.ok) throw new Error(`The archive answered ${res.status}`);
  /** @type {any} */
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('The archive sent something unexpected');
  return rows.filter((r) => r && typeof r === 'object');
}

function clamp(v, lo, hi, dflt) {
  const n = Math.round(num(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

function since(months) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months + 1);
  return d.toISOString().slice(0, 7);
}

function sizeClass(r) {
  if (!Number.isFinite(r)) return '';
  if (r < 1.25) return 'Earth-size';
  if (r < 2) return 'super-Earth';
  if (r < 6) return 'Neptune-size';
  return r < 15 ? 'Jupiter-size' : 'larger than Jupiter';
}

function period(days) {
  if (!Number.isFinite(days)) return '';
  if (days < 2) return `${(days * 24).toFixed(0)} h orbit`;
  if (days < 1000) return `${days < 10 ? days.toFixed(1) : Math.round(days)} d orbit`;
  return `${(days / 365.25).toFixed(1)} yr orbit`;
}

function svg(name, attrs, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = String(text);
  return e;
}

function drawChart() {
  const now = new Date().getFullYear();
  const start = clamp(dash.props.since, 1989, 2020, 1995);
  const years = [];
  for (let y = start; y <= now; y += 1) years.push({ year: y, by: new Map(), total: 0 });
  for (const c of data.counts) {
    const y = years[num(c.disc_year) - start];
    if (!y) continue;
    const m = methodOf(String(c.discoverymethod));
    const n = num(c.n) || 0;
    y.by.set(m, (y.by.get(m) ?? 0) + n);
    y.total += n;
  }
  const W = Math.round(chart.clientWidth) || 320;
  const H = Math.round(chart.clientHeight) || 110;
  const base = H - 12;
  const top = Math.max(1, ...years.map((y) => (pick ? (y.by.get(pick) ?? 0) : y.total)));
  const bw = W / years.length;
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const peak = years.reduce((a, b) => (b.total > a.total ? b : a), years[0]);
  chart.setAttribute(
    'aria-label',
    `${pick || 'All'} discoveries per year, ${start} to ${now}. Most in ${peak.year}: ${peak.total}.`,
  );
  const parts = [svg('line', { class: 'grid', x1: 0, x2: W, y1: base, y2: base })];
  years.forEach((y, i) => {
    let yTop = base;
    for (const m of METHODS) {
      if (pick && m.key !== pick) continue;
      const n = y.by.get(m.key) ?? 0;
      if (!n) continue;
      const h = ((base - 4) * n) / top;
      yTop -= h;
      const r = svg('rect', {
        x: i * bw + 0.5,
        y: yTop,
        width: Math.max(0.8, bw - 1),
        height: h,
        fill: m.fill,
        stroke: '#1a1c1f',
        'stroke-width': 0.3,
      });
      r.append(svg('title', {}, `${y.year} · ${m.key}: ${n}`));
      parts.push(r);
    }
  });
  parts.push(
    svg('text', { class: 'axis', x: 0, y: H - 1 }, start),
    svg('text', { class: 'axis', x: W, y: H - 1, 'text-anchor': 'end' }, now),
    svg('text', { class: 'axis', x: 2, y: 9 }, `max ${top.toLocaleString()} a year`),
  );
  chart.replaceChildren(...parts);

  const totals = new Map();
  for (const y of years) for (const [m, n] of y.by) totals.set(m, (totals.get(m) ?? 0) + n);
  $('legend').replaceChildren(
    ...METHODS.map((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(pick === m.key));
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = m.fill;
      b.append(sw, `${m.key} ${(totals.get(m.key) ?? 0).toLocaleString()}`);
      b.addEventListener('click', () => {
        pick = pick === m.key ? '' : m.key;
        drawChart();
        renderList();
      });
      return b;
    }),
  );
  const thisYear = years.at(-1)?.total ?? 0;
  $('year').textContent = `${thisYear.toLocaleString()} found in ${now} so far`;
}

function row(p) {
  const li = document.createElement('li');
  const r = num(p.pl_rade);
  const dot = document.createElement('span');
  dot.className = 'dot';
  const px = Number.isFinite(r) ? Math.max(6, Math.min(22, 5 + Math.sqrt(r) * 4)) : 6;
  dot.style.width = `${px}px`;
  dot.style.height = `${px}px`;
  const name = document.createElement('button');
  name.type = 'button';
  name.className = 'name';
  name.textContent = String(p.pl_name);
  const host = String(p.hostname ?? '');
  name.addEventListener('click', () => {
    if (host)
      void dash.openLink(
        `https://exoplanetarchive.ipac.caltech.edu/overview/${encodeURIComponent(host)}`,
      );
  });
  const method = document.createElement('span');
  method.className = 'method';
  method.textContent = String(p.discoverymethod ?? '');
  const mass = num(p.pl_bmasse);
  const eqt = num(p.pl_eqt);
  const dist = num(p.sy_dist);
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [
    sizeClass(r) && `${sizeClass(r)} ${r.toFixed(2)} R⊕`,
    Number.isFinite(mass) &&
      `${mass < 10 ? mass.toFixed(2) : Math.round(mass).toLocaleString()} M⊕`,
    period(num(p.pl_orbper)),
    Number.isFinite(eqt) && `${Math.round(eqt)} K`,
    Number.isFinite(dist) &&
      `${dist < 30 ? (dist * 3.26156).toFixed(1) : Math.round(dist * 3.26156).toLocaleString()} ly`,
    p.st_spectype && `star ${String(p.st_spectype)}`,
    tab === 'new' ? p.disc_pubdate : p.disc_year,
  ]
    .filter(Boolean)
    .join(' · ');
  li.append(dot, name, method, meta);
  return li;
}

function renderList() {
  document
    .querySelectorAll('[data-tab]')
    .forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === tab)));
  $('note').textContent = NOTES[tab] ?? '';
  const rows = (data[tab] ?? [])
    .filter((p) => p.pl_name && (!pick || methodOf(String(p.discoverymethod)) === pick))
    .slice(0, 150)
    .map(row);
  if (rows.length) list.replaceChildren(...rows);
  else {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = pick ? `No planets found by ${pick} here.` : 'Nothing to show.';
    list.replaceChildren(li);
  }
}

async function load() {
  const months = clamp(dash.props.months, 1, 24, 12);
  status.textContent = 'Loading…';
  try {
    const counts = await query(
      'select disc_year,discoverymethod,count(*) as n from pscomppars group by disc_year,discoverymethod',
    );
    const total = counts.reduce((s, c) => s + (num(c.n) || 0), 0);
    $('total').textContent = `${total.toLocaleString()} confirmed exoplanets`;
    data = { ...data, counts };
    drawChart();
    const recent = await query(
      `select ${COLS} from pscomppars where disc_pubdate >= '${since(months)}' order by disc_pubdate desc`,
    );
    data.new = recent.sort((a, b) => String(b.disc_pubdate).localeCompare(String(a.disc_pubdate)));
    renderList();
    data.temperate = await query(
      `select ${COLS} from pscomppars where pl_eqt between 175 and 320 and pl_rade < 2.5 order by sy_dist`,
    );
    data.near = await query(`select ${COLS} from pscomppars where sy_dist < 10 order by sy_dist`);
    for (const k of ['temperate', 'near']) data[k].sort((a, b) => num(a.sy_dist) - num(b.sy_dist));
    renderList();
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

document.querySelectorAll('[data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    tab = String(b.getAttribute('data-tab'));
    renderList();
  }),
);

dash.onResize(() => {
  if (data.counts.length) drawChart();
});
dash.refresh(21600, load);
dash.onProps(() => void load());
