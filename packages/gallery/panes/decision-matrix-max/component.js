// Several weighted decisions kept in dash.storage: score options against criteria (weights
// 0–10), rank them in a chart, test how sensitive the leader is to each weight, and decide.
const SVG = 'http://www.w3.org/2000/svg';
const MAX = 8;
const MAX_DECISIONS = 12;
const $ = (id) => document.getElementById(id);
const table = $('matrix');
const titleInput = /** @type {HTMLInputElement} */ ($('title'));
const notesInput = /** @type {HTMLTextAreaElement} */ ($('notes'));
const best = $('best');
const chart = $('chart');
const addOption = /** @type {HTMLButtonElement} */ ($('add-option'));
const addCriterion = /** @type {HTMLButtonElement} */ ($('add-criterion'));
const newBtn = /** @type {HTMLButtonElement} */ ($('new'));
const VIEWS = { scores: 'Scores', sens: 'Sensitivity', notes: 'Notes' };

const int = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback;
};
const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
let nextId = 1;

const EXAMPLES = [
  {
    title: 'Which laptop?',
    criteria: [
      { name: 'Price', weight: 8 },
      { name: 'Battery', weight: 6 },
      { name: 'Weight', weight: 4 },
      { name: 'Screen', weight: 5 },
    ],
    options: [
      { name: 'Model A', scores: [4, 3, 4, 3] },
      { name: 'Model B', scores: [2, 5, 3, 5] },
      { name: 'Model C', scores: [5, 2, 2, 2] },
    ],
    notes: 'Check the keyboard in a shop before buying.',
  },
  {
    title: 'Where to hold the offsite?',
    criteria: [
      { name: 'Cost', weight: 7 },
      { name: 'Travel time', weight: 5 },
      { name: 'Rooms', weight: 3 },
    ],
    options: [
      { name: 'City hotel', scores: [2, 5, 4] },
      { name: 'Country house', scores: [4, 2, 5] },
    ],
  },
];

function load(v) {
  const criteria = (Array.isArray(v?.criteria) ? v.criteria : [])
    .slice(0, MAX)
    .map((c) => ({ id: nextId++, name: text(c?.name, 40), weight: int(c?.weight, 0, 10, 5) }));
  const options = (Array.isArray(v?.options) ? v.options : []).slice(0, MAX).map((o) => ({
    id: nextId++,
    name: text(o?.name, 40),
    scores: Object.fromEntries(
      criteria.map((c, i) => [c.id, int(Array.isArray(o?.scores) ? o.scores[i] : 3, 1, 5, 3)]),
    ),
  }));
  const decided =
    v?.decided && typeof v.decided.option === 'string' && DATE.test(v.decided.date)
      ? { option: v.decided.option.slice(0, 40), date: v.decided.date }
      : null;
  return {
    id: nextId++,
    title: text(v?.title, 60),
    criteria,
    options,
    notes: text(v?.notes, 3000),
    decided,
  };
}

const blankDecision = () =>
  load({
    title: '',
    criteria: [{ name: '', weight: 5 }],
    options: [
      { name: '', scores: [3] },
      { name: '', scores: [3] },
    ],
  });

function plain(d) {
  return {
    title: d.title,
    criteria: d.criteria.map((c) => ({ name: c.name, weight: c.weight })),
    options: d.options.map((o) => ({
      name: o.name,
      scores: d.criteria.map((c) => o.scores[c.id]),
    })),
    notes: d.notes,
    decided: d.decided,
  };
}

let list = EXAMPLES.map(load);
let current = 0;
try {
  const saved = /** @type {any} */ (await dash.storage.get('decisions'));
  if (saved !== undefined && Array.isArray(saved?.list)) {
    list = saved.list.slice(0, MAX_DECISIONS).map(load);
    current = int(saved.current, 0, Math.max(list.length - 1, 0), 0);
  }
} catch (err) {
  dash.log('could not read decisions:', err.code ?? err);
}
if (list.length === 0) list = [blankDecision()];
let view = 'scores';
let asking = false;
let timer;

const d = () => list[current];

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('decisions', { current, list: list.map(plain) })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const optName = (o) => o.name.trim() || `Option ${String(d().options.indexOf(o) + 1)}`;
const critName = (c) => c.name.trim() || `Criterion ${String(d().criteria.indexOf(c) + 1)}`;
const titleOf = (x) => x.title.trim() || 'Untitled decision';

// Weighted score as a share of the best possible, with optional weight overrides by criterion id.
function scoreOf(o, over = {}) {
  let top = 0;
  let got = 0;
  for (const c of d().criteria) {
    const w = over[c.id] ?? c.weight;
    top += w * 5;
    got += w * (o.scores[c.id] ?? 3);
  }
  return top > 0 ? (got / top) * 100 : 0;
}

// The leading options (more than one on a tie) under the given weights.
function leaders(over = {}) {
  const scores = d().options.map((o) => scoreOf(o, over));
  const top = Math.max(...scores);
  return d().options.filter((_, i) => Math.abs(scores[i] - top) < 1e-9);
}

function el(tag, cls, content) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (content !== undefined) e.textContent = content;
  return e;
}

function button(label, onClick, cls) {
  const b = /** @type {HTMLButtonElement} */ (el('button', cls, label));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function svg(tag, attrs) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function select(value, lo, hi, label, onChange) {
  const s = document.createElement('select');
  s.setAttribute('aria-label', label);
  for (let i = lo; i <= hi; i += 1) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = String(i);
    s.append(opt);
  }
  s.value = String(value);
  s.addEventListener('change', () => onChange(Number(s.value)));
  return s;
}

function nameInput(item, placeholder, onInput) {
  const input = document.createElement('input');
  input.maxLength = 40;
  input.value = item.name;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', `${placeholder} name`);
  input.addEventListener('input', () => {
    item.name = input.value.slice(0, 40);
    onInput();
  });
  return input;
}

function drawList() {
  $('decisions').replaceChildren(
    ...list.map((x, i) => {
      const li = document.createElement('li');
      const b = button(
        '',
        () => {
          current = i;
          asking = false;
          save();
          drawAll();
        },
        '',
      );
      b.setAttribute('aria-current', String(i === current));
      b.append(
        el('span', 'name', titleOf(x)),
        el(
          'span',
          'sub',
          x.decided ? `Decided: ${x.decided.option}` : `${String(x.options.length)} options`,
        ),
      );
      li.append(b);
      return li;
    }),
  );
  newBtn.disabled = list.length >= MAX_DECISIONS;
}

function drawDelete() {
  const box = $('delete-box');
  if (!asking) {
    box.replaceChildren(
      button(
        'Delete',
        () => {
          asking = true;
          drawDelete();
        },
        'quiet',
      ),
    );
    return;
  }
  const yes = button(
    'Delete',
    () => {
      list.splice(current, 1);
      if (list.length === 0) list = [blankDecision()];
      current = Math.min(current, list.length - 1);
      asking = false;
      save();
      drawAll();
    },
    'danger',
  );
  const no = button(
    'Keep',
    () => {
      asking = false;
      drawDelete();
    },
    '',
  );
  box.replaceChildren(el('span', '', 'Delete this decision?'), yes, no);
  yes.focus();
}

function drawTabs() {
  $('tabs').replaceChildren(
    ...Object.entries(VIEWS).map(([key, label]) => {
      const b = button(label, () => {
        view = key;
        drawTabs();
        drawView();
      });
      b.setAttribute('aria-pressed', String(view === key));
      return b;
    }),
  );
  for (const key of Object.keys(VIEWS)) $(`view-${key}`).hidden = key !== view;
}

function drawBest() {
  const opts = d().options;
  best.classList.toggle('has', opts.length > 1);
  if (opts.length < 2) {
    best.textContent = 'Add at least two options to compare.';
    return;
  }
  const lead = leaders();
  if (lead.length > 1) {
    best.textContent = `Tie: ${lead.map(optName).join(', ')}`;
    return;
  }
  const scores = opts.map((o) => scoreOf(o));
  const top = scoreOf(lead[0]);
  const second = Math.max(...scores.filter((s, i) => opts[i] !== lead[0]));
  best.textContent = `Best: ${optName(lead[0])}, ${String(Math.round(top - second))} points ahead`;
}

function drawChart() {
  const opts = d().options;
  const rows = opts.map((o) => ({ o, s: scoreOf(o) })).sort((a, b) => b.s - a.s);
  const lead = new Set(opts.length > 1 ? leaders() : []);
  const h = rows.length * 20 + 4;
  chart.setAttribute('viewBox', `0 0 400 ${String(h)}`);
  chart.replaceChildren(
    ...rows.map(({ o, s }, i) => {
      const g = svg('g', {});
      const y = i * 20 + 2;
      const label = svg('text', { x: 0, y: y + 13 });
      label.textContent = optName(o).slice(0, 18);
      const bar = svg('rect', {
        class: lead.has(o) ? 'bar win' : 'bar',
        x: 120,
        y: y + 3,
        width: Math.max(2, (s / 100) * 230),
        height: 12,
        rx: 2,
      });
      const val = svg('text', { class: 'val', x: 400, y: y + 13 });
      val.textContent = `${String(Math.round(s))}%`;
      g.append(label, bar, val);
      return g;
    }),
  );
  chart.setAttribute(
    'aria-label',
    `Ranking: ${rows.map(({ o, s }) => `${optName(o)} ${String(Math.round(s))}%`).join(', ')}`,
  );
}

function drawTable(focus) {
  const x = d();
  const hr = document.createElement('tr');
  hr.append(el('th', '', 'Option'));
  x.criteria.forEach((c, i) => {
    const th = document.createElement('th');
    th.scope = 'col';
    const row = el('div', 'head-cell');
    row.append(
      nameInput(c, `Criterion ${String(i + 1)}`, () => {
        save();
        drawSens();
      }),
    );
    if (x.criteria.length > 1) {
      const rm = button(
        '×',
        () => {
          x.criteria = x.criteria.filter((y) => y !== c);
          save();
          drawScores();
        },
        'x',
      );
      rm.setAttribute('aria-label', `Remove ${critName(c)}`);
      row.append(rm);
    }
    const w = el('label', 'weight');
    w.append(
      'Weight',
      select(c.weight, 0, 10, `Weight of ${critName(c)}`, (v) => {
        c.weight = v;
        save();
        drawResults();
      }),
    );
    th.append(row, w);
    hr.append(th);
  });
  const totalHead = el('th', '', 'Total');
  totalHead.style.textAlign = 'right';
  hr.append(totalHead, document.createElement('th'));
  const head = document.createElement('thead');
  head.append(hr);

  const body = document.createElement('tbody');
  x.options.forEach((o, i) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.append(
      nameInput(o, `Option ${String(i + 1)}`, () => {
        save();
        drawResults();
      }),
    );
    tr.append(th);
    for (const c of x.criteria) {
      const td = document.createElement('td');
      td.append(
        select(o.scores[c.id] ?? 3, 1, 5, `${optName(o)}: ${critName(c)} score`, (v) => {
          o.scores[c.id] = v;
          save();
          drawResults();
        }),
      );
      tr.append(td);
    }
    const total = el('td', 'total');
    const meter = el('div', 'meter');
    meter.append(document.createElement('span'));
    total.append('0%', meter);
    const xCell = document.createElement('td');
    if (x.options.length > 1) {
      const rm = button(
        '×',
        () => {
          x.options = x.options.filter((y) => y !== o);
          save();
          drawScores();
        },
        'x',
      );
      rm.setAttribute('aria-label', `Remove ${optName(o)}`);
      xCell.append(rm);
    }
    tr.append(total, xCell);
    body.append(tr);
  });
  table.replaceChildren(head, body);
  addOption.disabled = x.options.length >= MAX;
  addCriterion.disabled = x.criteria.length >= MAX;
  if (focus === 'option')
    /** @type {HTMLInputElement} */ (body.querySelector('tr:last-child input'))?.focus();
  if (focus === 'criterion')
    /** @type {HTMLInputElement} */ (head.querySelector('th:nth-last-child(3) input'))?.focus();
}

function drawTotals() {
  const opts = d().options;
  const lead = new Set(opts.length > 1 ? leaders() : []);
  table.querySelectorAll('tbody tr').forEach((tr, i) => {
    const s = Math.round(scoreOf(opts[i]));
    tr.classList.toggle('win', lead.has(opts[i]));
    const total = tr.querySelector('.total');
    total.firstChild.textContent = `${String(s)}%`;
    /** @type {HTMLElement} */ (total.querySelector('.meter span')).style.width = `${String(s)}%`;
  });
}

// For each criterion, try every weight 0–10 with the others fixed, and see who leads.
function drawSens() {
  const x = d();
  const ul = $('sens');
  if (x.options.length < 2 || x.criteria.length === 0) {
    ul.replaceChildren(el('li', 'say', 'Add at least two options to test.'));
    return;
  }
  const lead = leaders();
  if (lead.length > 1) {
    ul.replaceChildren(el('li', 'say', 'The options are tied; change a score or weight first.'));
    return;
  }
  const winner = lead[0];
  let steady = 0;
  ul.replaceChildren(
    ...x.criteria.map((c) => {
      const cells = Array.from({ length: 11 }, (_, w) => {
        const top = leaders({ [c.id]: w });
        return {
          w,
          hold: top.length === 1 && top[0] === winner,
          tie: top.length > 1 && top.includes(winner),
          top,
        };
      });
      let lo = c.weight;
      let hi = c.weight;
      while (lo > 0 && cells[lo - 1].hold) lo -= 1;
      while (hi < 10 && cells[hi + 1].hold) hi += 1;
      const strip = el('span', 'strip');
      strip.setAttribute('aria-hidden', 'true');
      for (const cell of cells) {
        const s = el('span', cell.hold ? 'hold' : cell.tie ? 'tie' : '');
        if (cell.w === c.weight) s.classList.add('here');
        s.title = `Weight ${String(cell.w)}: ${cell.top.map(optName).join(' and ')}${cell.top.length > 1 ? ' tie' : ' leads'}`;
        strip.append(s);
      }
      let say;
      if (lo === 0 && hi === 10) {
        steady += 1;
        say = `${optName(winner)} leads at every weight.`;
      } else {
        const parts = [];
        if (lo > 0)
          parts.push(`below ${String(lo)}: ${cells[lo - 1].top.map(optName).join(' / ')}`);
        if (hi < 10)
          parts.push(`above ${String(hi)}: ${cells[hi + 1].top.map(optName).join(' / ')}`);
        say = `Holds from ${String(lo)} to ${String(hi)}; ${parts.join(', ')}.`;
      }
      const li = document.createElement('li');
      li.append(
        el('span', 'crit', `${critName(c)} (${String(c.weight)})`),
        strip,
        el('span', 'say', say),
      );
      return li;
    }),
  );
  ul.prepend(
    el(
      'li',
      'say',
      `${optName(winner)} stays on top across every weight for ${String(steady)} of ${String(x.criteria.length)} criteria.`,
    ),
  );
}

function drawNotes() {
  const x = d();
  notesInput.value = x.notes;
  const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  $('decided').textContent = x.decided
    ? `Decided: ${x.decided.option} · ${fmt.format(new Date(`${x.decided.date}T12:00:00`))}`
    : '';
  const lead = x.options.length > 1 ? leaders() : [];
  const b = /** @type {HTMLButtonElement} */ ($('decide'));
  b.textContent = x.decided
    ? 'Reopen'
    : lead.length === 1
      ? `Decide: ${optName(lead[0])}`
      : 'Mark decided';
  b.disabled = !x.decided && lead.length !== 1;
}

function drawResults() {
  drawTotals();
  drawBest();
  drawChart();
  drawSens();
  drawNotes();
  drawList();
}

function drawScores(focus) {
  drawTable(focus);
  drawResults();
}

function drawView() {
  if (view === 'sens') drawSens();
  if (view === 'notes') drawNotes();
}

function drawAll() {
  titleInput.value = d().title;
  drawList();
  drawDelete();
  drawTabs();
  drawScores();
}

addOption.addEventListener('click', () => {
  const x = d();
  if (x.options.length >= MAX) return;
  x.options.push({
    id: nextId++,
    name: '',
    scores: Object.fromEntries(x.criteria.map((c) => [c.id, 3])),
  });
  save();
  drawScores('option');
});

addCriterion.addEventListener('click', () => {
  const x = d();
  if (x.criteria.length >= MAX) return;
  const c = { id: nextId++, name: '', weight: 5 };
  x.criteria.push(c);
  for (const o of x.options) o.scores[c.id] = 3;
  save();
  drawScores('criterion');
});

newBtn.addEventListener('click', () => {
  if (list.length >= MAX_DECISIONS) return;
  list.push(blankDecision());
  current = list.length - 1;
  view = 'scores';
  asking = false;
  save();
  drawAll();
  titleInput.focus();
});

$('decide').addEventListener('click', () => {
  const x = d();
  if (x.decided) x.decided = null;
  else {
    const lead = leaders();
    if (lead.length !== 1) return;
    x.decided = { option: optName(lead[0]), date: new Date().toLocaleDateString('en-CA') };
  }
  save();
  drawNotes();
  drawList();
});

titleInput.addEventListener('input', () => {
  d().title = titleInput.value.slice(0, 60);
  save();
  drawList();
});

notesInput.addEventListener('input', () => {
  d().notes = notesInput.value.slice(0, 3000);
  save();
});

drawAll();
