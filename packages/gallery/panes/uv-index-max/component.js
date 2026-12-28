// Today's hourly UV index forecast for up to six US ZIP codes from the EPA's Envirofacts service:
// a chart in EPA category colours for the picked place and every place compared side by side.
const API = 'https://data.epa.gov/efservice';
const SVG = 'http://www.w3.org/2000/svg';
const CATS = ['Low', 'Moderate', 'High', 'Very high', 'Extreme'];
const $ = (id) => document.getElementById(id);
const chart = $('chart');

/** @type {any[]} */
let places = [];
let picked = '';
let problem = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function level(uv) {
  if (uv >= 11) return 4;
  if (uv >= 8) return 3;
  if (uv >= 6) return 2;
  if (uv >= 3) return 1;
  return 0;
}

function hourOf(text) {
  const m = /(\d{1,2}) ?([AP]M)$/i.exec(String(text ?? '').trim());
  if (!m) return null;
  const pm = m[2].toUpperCase() === 'PM';
  return {
    label: `${Number(m[1])} ${m[2].toUpperCase()}`,
    hour: (Number(m[1]) % 12) + (pm ? 12 : 0),
  };
}

function zips() {
  const list = Array.isArray(dash.props.zips) ? dash.props.zips : [];
  return [...new Set(list.map((z) => String(z).trim()).filter((z) => /^\d{5}$/.test(z)))].slice(
    0,
    6,
  );
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (!res.ok) throw new Error(`The EPA answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return Array.isArray(json) ? json : [];
}

async function place(zip) {
  const [daily, hourly] = await Promise.all([
    get(`/getEnvirofactsUVDAILY/ZIP/${zip}/JSON`),
    get(`/getEnvirofactsUVHOURLY/ZIP/${zip}/JSON`),
  ]);
  const hours = hourly
    .map((h) => ({ uv: Number(h?.UV_VALUE), at: hourOf(h?.DATE_TIME), order: Number(h?.ORDER) }))
    .filter((h) => Number.isFinite(h.uv) && h.at)
    .sort((a, b) => a.order - b.order || a.at.hour - b.at.hour);
  const day = daily[0];
  const where = day ?? hourly[0];
  const peakHour = hours.length ? hours.reduce((a, b) => (b.uv > a.uv ? b : a)) : null;
  const official = Number(day?.UV_INDEX);
  return {
    zip,
    name: where?.CITY ? `${where.CITY}, ${where.STATE ?? ''}` : `ZIP ${zip}`,
    date: String(day?.DATE ?? String(hourly[0]?.DATE_TIME ?? '').split(' ')[0]),
    hours,
    peak: Number.isFinite(official) ? official : (peakHour?.uv ?? NaN),
    peakHour,
    alert: String(day?.UV_ALERT ?? '0') === '1',
    empty: !day && hours.length === 0,
  };
}

async function load() {
  const list = zips();
  problem = list.length === 0 ? 'Add one or more five-digit US ZIP codes in settings.' : '';
  const results = await Promise.allSettled(list.map(place));
  places = results.map((r, i) =>
    r.status === 'fulfilled'
      ? r.value
      : { zip: list[i], name: `ZIP ${list[i]}`, failed: true, hours: [] },
  );
  const bad = results.find((r) => r.status === 'rejected');
  if (bad && bad.status === 'rejected') {
    dash.log('uv planner call failed:', bad.reason?.code ?? String(bad.reason));
    if (results.every((r) => r.status === 'rejected'))
      problem =
        bad.reason?.name === 'DashError'
          ? `Could not reach the EPA (${bad.reason.code}).`
          : String(bad.reason?.message ?? 'The EPA sent something unexpected.');
  }
  if (!places.some((p) => p.zip === picked)) picked = places[0]?.zip ?? '';
  render();
}

function drawChart(p) {
  chart.replaceChildren();
  $('axis').replaceChildren();
  const hours = p?.hours ?? [];
  if (hours.length === 0) return;
  const top = Math.max(12, ...hours.map((h) => h.uv + 1));
  const y = (v) => 200 - (v / top) * 196;
  for (const v of [3, 6, 8, 11])
    chart.append(svg('line', { class: 'ref', x1: 0, x2: 480, y1: y(v), y2: y(v) }));
  const w = 480 / hours.length;
  hours.forEach((h, i) => {
    const bar = svg('rect', {
      class: `u${level(h.uv)}`,
      x: (i * w + w * 0.12).toFixed(1),
      y: y(Math.max(h.uv, 0.15)).toFixed(1),
      width: (w * 0.76).toFixed(1),
      height: (200 - y(Math.max(h.uv, 0.15))).toFixed(1),
    });
    const title = svg('title', {});
    title.textContent = `${h.at.label}: ${h.uv} (${CATS[level(h.uv)]})`;
    bar.append(title);
    chart.append(bar);
  });
  const every = hours.length > 12 ? 3 : 2;
  hours.forEach((h, i) => {
    if (i % every !== 0) return;
    const s = el('span', '', h.at.label);
    s.style.left = `${((i + 0.5) / hours.length) * 100}%`;
    $('axis').append(s);
  });
  chart.setAttribute(
    'aria-label',
    `Hourly UV index for ${p.name}: ${hours.map((h) => `${h.at.label} ${h.uv}`).join(', ')}`,
  );
}

function drawSummary(p) {
  const box = $('summary');
  if (problem) {
    box.textContent = problem;
    return;
  }
  if (!p || p.failed || p.empty) {
    box.textContent = p ? `No UV forecast for ${p.name} right now.` : 'Loading…';
    return;
  }
  const strong = el(
    'strong',
    '',
    Number.isFinite(p.peak) ? `Peak ${Math.round(p.peak)}` : 'Peak –',
  );
  const raised = p.hours.filter((h) => h.uv >= 3);
  const parts = [
    Number.isFinite(p.peak) ? CATS[level(p.peak)] : '',
    p.peakHour ? `highest at ${p.peakHour.at.label}` : '',
    raised.length
      ? `3+ from ${raised[0].at.label} to ${raised[raised.length - 1].at.label}`
      : 'no hour at 3+',
  ].filter(Boolean);
  box.replaceChildren(`${p.name}: `, strong, ` · ${parts.join(' · ')}`);
}

function drawPlaces() {
  const box = $('places');
  if (places.length === 0) {
    box.replaceChildren(el('li', 'small', problem || 'Loading…'));
    return;
  }
  box.replaceChildren(
    ...places.map((p) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.setAttribute('aria-current', String(p.zip === picked));
      const ok = !p.failed && !p.empty && Number.isFinite(p.peak);
      b.append(
        el(
          'span',
          ok ? `badge u${level(p.peak)}` : 'badge none',
          ok ? String(Math.round(p.peak)) : '–',
        ),
        el('span', 'place', p.name),
      );
      const small = el('span', 'small');
      if (ok) {
        const h3 = p.hours.filter((h) => h.uv >= 3).length;
        const h6 = p.hours.filter((h) => h.uv >= 6).length;
        small.append(`${CATS[level(p.peak)]} · ${h3} h at 3+ · ${h6} h at 6+`);
        if (p.alert) small.append(' ', el('span', 'alert', 'UV Alert'));
      } else small.append(p.failed ? 'Could not load' : 'No forecast');
      b.append(small);
      b.addEventListener('click', () => {
        picked = p.zip;
        render();
      });
      li.append(b);
      return li;
    }),
  );
}

function render() {
  const p = places.find((x) => x.zip === picked);
  $('date').textContent = String(p?.date ?? '').replace(
    /^(\w{3})\/(\d+)\/\d{4}$/,
    (_, m, d) => `${m} ${Number(d)}`,
  );
  drawSummary(p);
  drawChart(p);
  drawPlaces();
}

dash.refresh(3600, load);
dash.onProps(load);
