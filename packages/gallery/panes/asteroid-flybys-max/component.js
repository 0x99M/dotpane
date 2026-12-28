// Charts six months of asteroid and comet close approaches (NASA JPL, no key) by date and
// distance, sized by estimated diameter, with filters, a sortable list and per-object details.
const LD_AU = 0.00256955529;
const AU_KM = 149597870.7;
const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SVG = 'http://www.w3.org/2000/svg';
const chart = document.getElementById('chart');
const list = document.getElementById('list');
const summary = document.getElementById('summary');
const detail = document.getElementById('detail');

let view = { days: 60, ld: 19, sort: 'date' };
let all = null;
let shown = [];
let selected = '';

function parseDate(text) {
  const m = /^(\d{4})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(text ?? ''));
  if (m) {
    const month = MONTHS.indexOf(m[2]);
    if (month >= 0) return Date.UTC(Number(m[1]), month, Number(m[3]), Number(m[4]), Number(m[5]));
  }
  return Date.parse(String(text ?? ''));
}

function num(v) {
  return v === null || v === undefined || v === '' ? NaN : Number(v);
}

function rows(json) {
  const fields = Array.isArray(json?.fields) ? json.fields.map(String) : [];
  const data = Array.isArray(json?.data) ? json.data : [];
  const at = (row, name) => (fields.indexOf(name) >= 0 ? row[fields.indexOf(name)] : null);
  return data
    .filter((row) => Array.isArray(row))
    .map((row, i) => {
      const r = {
        id: `${String(at(row, 'des') ?? i)}@${String(at(row, 'jd') ?? i)}`,
        name: String(at(row, 'fullname') ?? at(row, 'des') ?? '').trim() || 'Unnamed object',
        time: parseDate(at(row, 'cd')),
        au: num(at(row, 'dist')),
        min: num(at(row, 'dist_min')),
        max: num(at(row, 'dist_max')),
        speed: num(at(row, 'v_rel')),
        sigma: String(at(row, 't_sigma_f') ?? ''),
        h: num(at(row, 'h')),
        diameter: num(at(row, 'diameter')),
        lo: NaN,
        hi: NaN,
        mid: NaN,
      };
      if (Number.isFinite(r.diameter) && r.diameter > 0) {
        r.lo = r.hi = r.mid = r.diameter * 1000;
      } else if (Number.isFinite(r.h)) {
        const d = (p) => (1329 / Math.sqrt(p)) * 10 ** (-r.h / 5) * 1000;
        r.lo = d(0.25);
        r.hi = d(0.05);
        r.mid = d(0.14);
      }
      return r;
    })
    .filter((r) => Number.isFinite(r.time) && Number.isFinite(r.au));
}

function metres(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km`;
  return `${m >= 100 ? Math.round(m / 10) * 10 : Math.max(1, Math.round(m))} m`;
}

function sizeText(r) {
  if (!Number.isFinite(r.mid)) return 'size unknown';
  if (r.lo === r.hi) return `${metres(r.mid)} measured`;
  return `about ${metres(r.lo)}–${metres(r.hi)}`;
}

function lunar(au) {
  const v = au / LD_AU;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} LD`;
}

function date(time, withTime) {
  return new Date(time).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: 'UTC',
  });
}

async function load() {
  try {
    const res = await dash.fetch(
      'https://ssd-api.jpl.nasa.gov/cad.api?date-min=now&date-max=%2B180&dist-max=0.05&sort=date&diameter=true&fullname=true',
      { cache: 3600 },
    );
    if (!res.ok) {
      summary.textContent = `JPL answered ${res.status}. Trying again in an hour.`;
      return;
    }
    all = rows(await res.json());
  } catch (err) {
    dash.log('JPL call failed:', err?.code ?? err);
    if (all === null) summary.textContent = 'Could not reach NASA JPL.';
  }
  render();
}

function el(name, attrs, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function render() {
  if (all === null) return;
  const start = Date.now() - 3600000;
  const end = Date.now() + view.days * DAY;
  shown = all.filter((r) => r.time >= start && r.time <= end && r.au / LD_AU <= view.ld);
  const inside = shown.filter((r) => r.au <= LD_AU).length;
  summary.textContent =
    shown.length === 0
      ? `Nothing within ${view.ld} LD in the next ${view.days} days.`
      : `${shown.length} flybys in ${view.days} days${inside ? ` · ${inside} inside the Moon's distance` : ''}`;
  drawChart(start, end);
  drawList();
  if (!shown.some((r) => r.id === selected)) {
    const closest = shown.reduce((a, b) => (a === null || b.au < a.au ? b : a), null);
    selected = closest ? closest.id : '';
  }
  select(selected, false);
}

function drawChart(start, end) {
  chart.replaceChildren();
  const L = 34;
  const R = 414;
  const T = 8;
  const B = 206;
  const x = (t) => L + ((t - start) / (end - start)) * (R - L);
  const y = (ld) => B - (ld / view.ld) * (B - T);
  chart.append(el('rect', { class: 'plot', x: L, y: T, width: R - L, height: B - T }));
  const step = view.ld === 1 ? 0.25 : view.ld === 5 ? 1 : 5;
  for (let v = 0; v <= view.ld + 1e-9; v += step) {
    chart.append(el('line', { class: 'grid', x1: L, x2: R, y1: y(v), y2: y(v) }));
    chart.append(
      el('text', { class: 'axis', x: L - 4, y: y(v) + 3, 'text-anchor': 'end' }, String(v)),
    );
  }
  const tick = view.days <= 30 ? 7 : view.days <= 60 ? 14 : 30;
  for (let t = start; t <= end; t += tick * DAY)
    chart.append(
      el('text', { class: 'axis', x: x(t), y: 222, 'text-anchor': 'middle' }, date(t, false)),
    );
  if (view.ld >= 1) {
    chart.append(el('line', { class: 'moon', x1: L, x2: R, y1: y(1), y2: y(1) }));
    chart.append(
      el('text', { class: 'moon-label', x: R - 4, y: y(1) - 4, 'text-anchor': 'end' }, 'Moon'),
    );
  }
  const sorted = [...shown].sort((a, b) => (b.mid || 0) - (a.mid || 0));
  for (const r of sorted) {
    const radius = Number.isFinite(r.mid)
      ? Math.max(2.5, Math.min(11, 2 + Math.log10(r.mid) * 2.2))
      : 3;
    const dot = el('circle', {
      class: r.au <= LD_AU ? 'dot inside' : 'dot',
      cx: x(r.time).toFixed(1),
      cy: y(r.au / LD_AU).toFixed(1),
      r: radius.toFixed(1),
      'data-id': r.id,
    });
    dot.append(el('title', {}, `${r.name} · ${lunar(r.au)} · ${date(r.time, false)}`));
    dot.addEventListener('click', () => select(r.id, true));
    chart.append(dot);
  }
  chart.setAttribute(
    'aria-label',
    `${shown.length} close approaches over ${view.days} days, by date and distance up to ${view.ld} lunar distances`,
  );
}

function drawList() {
  const sorted = [...shown].sort((a, b) =>
    view.sort === 'dist'
      ? a.au - b.au
      : view.sort === 'size'
        ? (b.mid || 0) - (a.mid || 0)
        : a.time - b.time,
  );
  list.replaceChildren(
    ...sorted.map((r) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = r.id;
      b.innerHTML = '<span class="name"></span><span class="ld"></span><span class="meta"></span>';
      const [name, ld, meta] = b.children;
      name.textContent = r.name;
      ld.textContent = lunar(r.au);
      ld.classList.toggle('inside', r.au <= LD_AU);
      meta.textContent = `${date(r.time, false)} · ${Number.isFinite(r.speed) ? `${r.speed.toFixed(1)} km/s · ` : ''}${sizeText(r)}`;
      b.addEventListener('click', () => select(r.id, false));
      li.append(b);
      return li;
    }),
  );
}

function select(id, scroll) {
  selected = id;
  for (const b of list.querySelectorAll('button')) b.classList.toggle('on', b.dataset.id === id);
  for (const ring of chart.querySelectorAll('.ring')) ring.remove();
  const r = shown.find((x) => x.id === id);
  if (r === undefined) {
    detail.textContent = '';
    return;
  }
  const dot = [...chart.querySelectorAll('.dot')].find((d) => d.getAttribute('data-id') === id);
  if (dot)
    chart.append(
      el('circle', {
        class: 'ring',
        cx: dot.getAttribute('cx'),
        cy: dot.getAttribute('cy'),
        r: Number(dot.getAttribute('r')) + 3,
      }),
    );
  const parts = [
    r.name,
    `${date(r.time, true)} UTC${r.sigma ? ` (± ${r.sigma.replace('< ', 'under ')})` : ''}`,
    `${lunar(r.au)} = ${Math.round(r.au * AU_KM).toLocaleString('en-US')} km`,
  ];
  if (Number.isFinite(r.min) && Number.isFinite(r.max) && r.max > r.min)
    parts.push(`range ${lunar(r.min)}–${lunar(r.max)}`);
  if (Number.isFinite(r.speed)) parts.push(`${r.speed.toFixed(2)} km/s`);
  if (Number.isFinite(r.h)) parts.push(`H ${r.h.toFixed(1)}`);
  parts.push(sizeText(r));
  detail.textContent = parts.join(' · ');
  if (scroll) list.querySelector('button.on')?.scrollIntoView?.({ block: 'nearest' });
}

/** The chip buttons matching a selector. */
function buttons(selector) {
  return /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll(selector));
}

function press() {
  for (const b of buttons('[data-days]'))
    b.setAttribute('aria-pressed', String(Number(b.dataset.days) === view.days));
  for (const b of buttons('[data-ld]'))
    b.setAttribute('aria-pressed', String(Number(b.dataset.ld) === view.ld));
  for (const b of buttons('[data-sort]'))
    b.setAttribute('aria-pressed', String(b.dataset.sort === view.sort));
}

function change(next) {
  view = { ...view, ...next };
  press();
  render();
  dash.storage.set('view', view).catch((err) => dash.log('could not save view:', err?.code ?? err));
}

for (const b of buttons('[data-days]'))
  b.addEventListener('click', () => change({ days: Number(b.dataset.days) }));
for (const b of buttons('[data-ld]'))
  b.addEventListener('click', () => change({ ld: Number(b.dataset.ld) }));
for (const b of buttons('[data-sort]'))
  b.addEventListener('click', () => change({ sort: b.dataset.sort }));

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('view');
    if (saved && typeof saved === 'object') {
      if ([30, 60, 180].includes(saved.days)) view.days = saved.days;
      if ([1, 5, 19].includes(saved.ld)) view.ld = saved.ld;
      if (['date', 'dist', 'size'].includes(saved.sort)) view.sort = saved.sort;
    }
  } catch (err) {
    dash.log('could not read view:', err?.code ?? err);
  }
  press();
  dash.refresh(3600, load);
}

void start();
