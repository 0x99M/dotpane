// A care book for up to six pets kept in dash.storage: feeds, walks, medicines and grooming with
// times, a week grid, weigh-ins on a chart, and repeating dates that roll on when done.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const PETS = 6;
const KEEP_DAYS = 21;
const LOG = 200;
const KINDS = { feed: 'Fed', walk: 'Walk', meds: 'Medicine', groom: 'Groomed' };
const LB = 2.20462;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDay = (v) => typeof v === 'string' && DATE.test(v);

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addMonths = (d, n) => {
  const out = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
  return new Date(out.getFullYear(), out.getMonth(), Math.min(d.getDate(), last));
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtWeek = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });

function newPet(id, name) {
  return { id, name, kind: '', meals: 2, log: [], weights: [], dates: [] };
}

function cleanPet(p, i) {
  const log = (Array.isArray(p.log) ? p.log : [])
    .filter((e) => isObj(e) && Object.hasOwn(KINDS, e.k) && typeof e.t === 'string')
    .map((e) => ({
      t: Date.parse(e.t),
      k: e.k,
      m: Number.isInteger(e.m) && e.m >= 1 && e.m <= 600 ? e.m : 0,
      n: str(e.n, 60),
    }))
    .filter((e) => Number.isFinite(e.t))
    .sort((a, b) => a.t - b.t)
    .slice(-LOG);
  const weights = (Array.isArray(p.weights) ? p.weights : [])
    .filter((w) => isObj(w) && isDay(w.d) && Number.isFinite(w.kg) && w.kg > 0 && w.kg < 500)
    .map((w) => ({ d: w.d, kg: w.kg }))
    .sort((a, b) => a.d.localeCompare(b.d))
    .slice(-60);
  const dates = (Array.isArray(p.dates) ? p.dates : [])
    .filter((d) => isObj(d) && str(d.name, 30) !== '' && isDay(d.d))
    .map((d, k) => ({
      id: Number.isInteger(d.id) ? d.id : k + 1,
      name: str(d.name, 30),
      d: d.d,
      every: Number.isInteger(d.every) && d.every >= 0 && d.every <= 60 ? d.every : 0,
    }))
    .slice(0, 16);
  return {
    id: Number.isInteger(p.id) ? p.id : i + 1,
    name: str(p.name, 24) || `Pet ${i + 1}`,
    kind: str(p.kind, 20),
    meals: Number.isInteger(p.meals) && p.meals >= 1 && p.meals <= 6 ? p.meals : 2,
    log,
    weights,
    dates,
  };
}

function clean(value) {
  if (!isObj(value) || !Array.isArray(value.pets)) return { sel: 1, pets: [newPet(1, 'Biscuit')] };
  const pets = value.pets.filter(isObj).map(cleanPet).slice(0, PETS);
  if (pets.length === 0) pets.push(newPet(1, 'Biscuit'));
  return { sel: pets.some((p) => p.id === value.sel) ? value.sel : pets[0].id, pets };
}

let props = dash.props;
let state = clean(undefined);
try {
  state = clean(await dash.storage.get('pets'));
} catch (err) {
  dash.log('could not read the pet book:', err.code ?? err);
}
let view = 'today';
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = addDays(today(), -KEEP_DAYS).getTime();
    const stored = {
      sel: state.sel,
      pets: state.pets.map((p) => ({
        ...p,
        log: p.log
          .filter((e) => e.t >= oldest)
          .map((e) => ({ t: new Date(e.t).toISOString(), k: e.k, m: e.m, n: e.n })),
      })),
    };
    dash.storage.set('pets', stored).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const pet = () => state.pets.find((p) => p.id === state.sel) ?? state.pets[0];
const lb = () => props.unit === 'lb';
const showW = (kg) => `${(lb() ? kg * LB : kg).toFixed(1)} ${lb() ? 'lb' : 'kg'}`;
const dayLog = (p, d) => {
  const from = d.getTime();
  const to = addDays(d, 1).getTime();
  return p.log.filter((e) => e.t >= from && e.t < to);
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}
function armed(b, text) {
  if (b.dataset.armed === '1') return true;
  b.dataset.armed = '1';
  b.textContent = 'Sure?';
  setTimeout(() => {
    b.dataset.armed = '';
    b.textContent = text;
  }, 3000);
  return false;
}

function entryText(e) {
  return [KINDS[e.k], e.k === 'walk' && e.m > 0 ? `${e.m} min` : '', e.n]
    .filter(Boolean)
    .join(' · ');
}

function renderToday() {
  const p = pet();
  const list = dayLog(p, today());
  const fed = list.filter((e) => e.k === 'feed').length;
  const walked = list.filter((e) => e.k === 'walk').reduce((a, e) => a + e.m, 0);
  const stats = el('dl', 'stats');
  const stat = (k, v, on) => {
    const dd = el('dd', on ? 'on' : '', v);
    stats.append(el('dt', '', k), dd);
  };
  stat('Fed', `${fed}/${p.meals}`, fed >= p.meals);
  stat('Walks', String(list.filter((e) => e.k === 'walk').length), false);
  stat('Walked', `${walked} min`, false);
  stat('Medicine', String(list.filter((e) => e.k === 'meds').length), false);

  const ul = el('ul', 'log');
  for (const e of [...list].reverse()) {
    const li = el('li');
    const x = btn(
      '×',
      'undo',
      () => {
        p.log = p.log.filter((y) => y !== e);
        save();
        render();
      },
      `Undo ${KINDS[e.k]} at ${fmtTime.format(new Date(e.t))}`,
    );
    li.append(
      el('span', 'time', fmtTime.format(new Date(e.t))),
      el('span', 'what', entryText(e)),
      x,
    );
    ul.append(li);
  }
  if (list.length === 0) ul.append(el('li', 'note', `Nothing logged for ${p.name} today.`));

  const nodes = [stats, ul];
  const soon = p.dates
    .map((d) => ({ d, n: between(today(), parseDay(d.d)) }))
    .filter((x) => x.n <= 7)
    .sort((a, b) => a.n - b.n);
  for (const { d, n } of soon)
    nodes.push(
      el(
        'p',
        'due',
        `${d.name} ${n < 0 ? `was due ${-n} d ago` : n === 0 ? 'is due today' : `in ${n} d`}`,
      ),
    );
  const others = state.pets.filter((x) => x.id !== p.id);
  if (others.length > 0) {
    nodes.push(el('h3', '', 'Other pets today'));
    const o = el('ul', 'others');
    for (const x of others) {
      const l = dayLog(x, today());
      const f = l.filter((e) => e.k === 'feed').length;
      const last = l[l.length - 1];
      const li = el('li', f < x.meals ? 'todo' : '');
      li.append(
        btn(
          x.name,
          'pick',
          () => {
            state.sel = x.id;
            save();
            render();
          },
          `Show ${x.name}`,
        ),
        el(
          'span',
          'sub',
          [
            `fed ${f}/${x.meals}`,
            last ? `last ${entryText(last).toLowerCase()} ${fmtTime.format(new Date(last.t))}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      o.append(li);
    }
    nodes.push(o);
  }
  return nodes;
}

function renderWeek() {
  const p = pet();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today(), i - 6));
  const table = el('table', 'week');
  const head = el('tr');
  head.append(el('th', '', ''));
  days.forEach((d, i) =>
    head.append(el('th', i === 6 ? 'now' : '', `${fmtWeek.format(d)} ${d.getDate()}`)),
  );
  const thead = el('thead');
  thead.append(head);
  const tbody = el('tbody');
  const of = (l, k) => l.filter((e) => e.k === k);
  const rows = [
    { name: 'Feeds', count: (l) => of(l, 'feed').length, good: (n) => n >= p.meals },
    { name: 'Walks', count: (l) => of(l, 'walk').length, good: (n) => n > 0 },
    {
      name: 'Walk min',
      count: (l) => of(l, 'walk').reduce((a, e) => a + e.m, 0),
      good: (n) => n >= 30,
    },
    { name: 'Medicine', count: (l) => of(l, 'meds').length, good: (n) => n > 0 },
    { name: 'Groomed', count: (l) => of(l, 'groom').length, good: (n) => n > 0 },
  ];
  for (const { name, count, good } of rows) {
    const tr = el('tr');
    tr.append(el('th', '', name));
    for (const d of days) {
      const n = count(dayLog(p, d));
      tr.append(el('td', good(n) ? 'on' : '', n > 0 ? String(n) : '·'));
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);

  // Walk minutes for the last 21 days as bars.
  const span = Array.from({ length: KEEP_DAYS }, (_, i) => addDays(today(), i - KEEP_DAYS + 1));
  const mins = span.map((d) =>
    dayLog(p, d)
      .filter((e) => e.k === 'walk')
      .reduce((a, e) => a + e.m, 0),
  );
  const top = Math.max(30, ...mins);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'bars');
  svg.setAttribute('viewBox', `0 0 ${KEEP_DAYS * 10} 50`);
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Walk minutes over the last three weeks: ${mins.reduce((a, b) => a + b, 0)} minutes in all`,
  );
  mins.forEach((m, i) => {
    const h = Math.max(1, Math.round((m / top) * 44));
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * 10 + 1));
    r.setAttribute('y', String(46 - h));
    r.setAttribute('width', '8');
    r.setAttribute('height', String(h));
    r.setAttribute('class', i === KEEP_DAYS - 1 ? 'now' : m > 0 ? 'on' : '');
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `${fmtShort.format(span[i])}: ${m} min`;
    r.append(t);
    svg.append(r);
  });
  return [table, el('h3', '', 'Walk minutes, last 3 weeks'), svg];
}

function renderWeight() {
  const p = pet();
  const nodes = [];
  const from = dayKey(addDays(today(), -365));
  const pts = p.weights.filter((w) => w.d >= from);
  if (pts.length >= 2) {
    const W = 300;
    const H = 110;
    const t0 = parseDay(pts[0].d).getTime();
    const t1 = Math.max(parseDay(pts[pts.length - 1].d).getTime(), t0 + 86400000);
    const lo = Math.min(...pts.map((w) => w.kg));
    const hi = Math.max(...pts.map((w) => w.kg));
    const pad2 = Math.max(0.2, (hi - lo) * 0.15);
    const x = (d) => 30 + ((parseDay(d).getTime() - t0) / (t1 - t0)) * (W - 40);
    const y = (kg) => 10 + (1 - (kg - lo + pad2) / (hi - lo + pad2 * 2)) * (H - 30);
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'wchart');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute(
      'aria-label',
      `${p.name}'s weight from ${showW(pts[0].kg)} to ${showW(pts[pts.length - 1].kg)}`,
    );
    const add = (tag, attrs, text) => {
      const n = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      if (text !== undefined) n.textContent = text;
      svg.append(n);
      return n;
    };
    for (const kg of [lo, hi]) {
      add('line', { x1: 30, x2: W - 6, y1: y(kg), y2: y(kg), class: 'grid' });
      add('text', { x: 0, y: y(kg) + 3, class: 'tick' }, (lb() ? kg * LB : kg).toFixed(1));
    }
    add('polyline', {
      points: pts.map((w) => `${x(w.d).toFixed(1)},${y(w.kg).toFixed(1)}`).join(' '),
      class: 'path',
    });
    pts.forEach((w, i) => {
      const c = add('circle', {
        cx: x(w.d),
        cy: y(w.kg),
        r: i === pts.length - 1 ? 4 : 2.5,
        class: i === pts.length - 1 ? 'last' : 'dot',
      });
      const t = document.createElementNS(SVG, 'title');
      t.textContent = `${fmtDate.format(parseDay(w.d))}: ${showW(w.kg)}`;
      c.append(t);
    });
    add('text', { x: 30, y: H - 4, class: 'tick' }, fmtShort.format(parseDay(pts[0].d)));
    add(
      'text',
      { x: W - 6, y: H - 4, class: 'tick end' },
      fmtShort.format(parseDay(pts[pts.length - 1].d)),
    );
    nodes.push(svg);
  } else nodes.push(el('p', 'note', 'Two weigh-ins or more draw a chart.'));

  const form = document.createElement('form');
  form.className = 'line';
  form.innerHTML =
    '<label for="wval">Weight</label><input id="wval" type="number" min="0.1" max="999" step="0.1" required /><input id="wday" type="date" aria-label="Date" required /><button type="submit" class="go">Add</button>';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = Number($('wval').value);
    const d = String($('wday').value);
    if (!(v > 0) || !isDay(d)) return;
    const kg = lb() ? v / LB : v;
    p.weights = [...p.weights.filter((w) => w.d !== d), { d, kg: Math.round(kg * 100) / 100 }]
      .sort((a, b) => a.d.localeCompare(b.d))
      .slice(-60);
    save();
    render();
    $('wval').focus();
  });
  nodes.push(form);
  const ul = el('ul', 'log');
  const rev = [...p.weights].reverse();
  rev.slice(0, 20).forEach((w, i) => {
    const prev = rev[i + 1];
    const diff = prev ? w.kg - prev.kg : 0;
    const li = el('li');
    const x = btn(
      '×',
      'undo',
      () => {
        p.weights = p.weights.filter((y) => y !== w);
        save();
        render();
      },
      `Remove the weigh-in of ${w.d}`,
    );
    li.append(
      el('span', 'time', fmtDate.format(parseDay(w.d))),
      el(
        'span',
        'what',
        `${showW(w.kg)}${prev ? ` (${diff >= 0 ? '+' : '−'}${showW(Math.abs(diff))})` : ''}`,
      ),
      x,
    );
    ul.append(li);
  });
  nodes.push(ul);
  return nodes;
}

function renderDates() {
  const p = pet();
  const ul = el('ul', 'dates');
  const sorted = [...p.dates].sort((a, b) => a.d.localeCompare(b.d));
  for (const d of sorted) {
    const n = between(today(), parseDay(d.d));
    const li = el('li', n < 0 ? 'late' : n <= 7 ? 'soon' : '');
    const done = btn(
      d.every > 0 ? 'Done' : 'Remove',
      'done',
      () => {
        if (d.every > 0) {
          // Roll on from today, or from the due day when done ahead of time.
          const base = n > 0 ? parseDay(d.d) : today();
          d.d = dayKey(addMonths(base, d.every));
        } else p.dates = p.dates.filter((x) => x.id !== d.id);
        save();
        render();
      },
      `${d.name} done`,
    );
    const x = btn(
      '×',
      'undo',
      () => {
        if (!armed(x, '×')) return;
        p.dates = p.dates.filter((y) => y.id !== d.id);
        save();
        render();
      },
      `Delete ${d.name}`,
    );
    li.append(
      el('span', 'what', d.name),
      done,
      x,
      el(
        'span',
        'sub',
        [
          n < 0 ? `${-n} days late` : n === 0 ? 'today' : `in ${n} days`,
          fmtDate.format(parseDay(d.d)),
          d.every > 0 ? `every ${d.every} month${d.every === 1 ? '' : 's'}` : 'once',
        ].join(' · '),
      ),
    );
    ul.append(li);
  }
  if (sorted.length === 0) ul.append(el('li', 'note', 'No dates yet.'));
  const form = document.createElement('form');
  form.className = 'line';
  form.innerHTML =
    '<input id="dname" maxlength="30" placeholder="Vaccination" aria-label="What" required /><input id="dday" type="date" aria-label="Next date" required /><label for="devery">every</label><input id="devery" type="number" min="0" max="60" value="12" aria-label="Months between, 0 for once" /><span>mo</span><button type="submit" class="go">Add</button>';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = str($('dname').value, 30);
    const d = String($('dday').value);
    const every = Math.round(Number($('devery').value || 0));
    if (name === '' || !isDay(d) || !(every >= 0 && every <= 60) || p.dates.length >= 16) return;
    const id = Math.max(0, ...p.dates.map((x) => x.id)) + 1;
    p.dates.push({ id, name, d, every });
    save();
    render();
    $('dname').focus();
  });
  return [ul, form];
}

function render() {
  const p = pet();
  $('pets').replaceChildren(
    ...state.pets.map((x) => {
      const b = btn(x.name, 'petbtn', () => {
        state.sel = x.id;
        save();
        render();
      });
      b.setAttribute('aria-pressed', String(x.id === p.id));
      return b;
    }),
  );
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const views = { today: renderToday, week: renderWeek, weight: renderWeight, dates: renderDates };
  $('main').replaceChildren(...(views[view] ?? renderToday)());
  $('ptitle').textContent = `Log for ${p.name}`;
  if (!$('petform').contains(document.activeElement)) {
    $('pname').value = p.name;
    $('pkind').value = p.kind;
    $('pmeals').value = String(p.meals);
  }
  $('addpet').disabled = state.pets.length >= PETS;
  $('delpet').disabled = state.pets.length <= 1;
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'today';
    render();
  });
for (const b of document.querySelectorAll('.tap'))
  b.addEventListener('click', () => {
    const k = b.getAttribute('data-k') ?? 'feed';
    const p = pet();
    const m = Math.round(Number($('mins').value));
    p.log = [
      ...p.log,
      {
        t: Date.now(),
        k,
        m: k === 'walk' && m >= 1 && m <= 600 ? m : 0,
        n: str($('lognote').value, 60),
      },
    ].slice(-LOG);
    $('lognote').value = '';
    save();
    render();
  });

$('petform').addEventListener('submit', (e) => {
  e.preventDefault();
  const p = pet();
  const name = str($('pname').value, 24);
  if (name === '') return;
  p.name = name;
  p.kind = str($('pkind').value, 20);
  const meals = Math.round(Number($('pmeals').value));
  if (meals >= 1 && meals <= 6) p.meals = meals;
  $('pname').blur();
  save();
  render();
});
$('addpet').addEventListener('click', () => {
  if (state.pets.length >= PETS) return;
  const id = Math.max(0, ...state.pets.map((p) => p.id)) + 1;
  state.pets.push(newPet(id, `Pet ${state.pets.length + 1}`));
  state.sel = id;
  save();
  render();
  $('pname').focus();
  $('pname').select();
});
$('delpet').addEventListener('click', () => {
  const b = $('delpet');
  if (state.pets.length <= 1 || !armed(b, 'Delete')) return;
  b.dataset.armed = '';
  b.textContent = 'Delete';
  state.pets = state.pets.filter((p) => p.id !== state.sel);
  state.sel = state.pets[0].id;
  save();
  render();
});

// Redraw each minute on Today so a new day starts empty; other views only after midnight.
function tick() {
  if (view === 'today' && !$('main').contains(document.activeElement)) render();
  setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
}

dash.onProps((p) => {
  props = p;
  render();
});
setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
render();
