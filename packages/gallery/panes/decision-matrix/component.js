// A weighted decision matrix kept in dash.storage: criteria with weights 1–5, options scored
// 1–5 on each, and weighted totals as a share of the best possible score.
const MAX = 6;
const table = document.getElementById('matrix');
const titleInput = /** @type {HTMLInputElement} */ (document.getElementById('title'));
const best = document.getElementById('best');
const addOption = /** @type {HTMLButtonElement} */ (document.getElementById('add-option'));
const addCriterion = /** @type {HTMLButtonElement} */ (document.getElementById('add-criterion'));
const clearBtn = /** @type {HTMLButtonElement} */ (document.getElementById('clear'));

const int = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback;
};
const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
let nextId = 1;

const EXAMPLE = {
  title: 'Which laptop?',
  criteria: [
    { name: 'Price', weight: 5 },
    { name: 'Battery', weight: 3 },
    { name: 'Weight', weight: 2 },
  ],
  options: [
    { name: 'Model A', scores: [4, 3, 4] },
    { name: 'Model B', scores: [2, 5, 3] },
    { name: 'Model C', scores: [5, 2, 2] },
  ],
};
const EMPTY = {
  title: '',
  criteria: [{ name: '', weight: 3 }],
  options: [
    { name: '', scores: [3] },
    { name: '', scores: [3] },
  ],
};

// Scores are stored by criterion position, so the stored value stays small and plain.
function load(v) {
  const criteria = (Array.isArray(v?.criteria) ? v.criteria : [])
    .slice(0, MAX)
    .map((c) => ({ id: nextId++, name: text(c?.name, 40), weight: int(c?.weight, 1, 5, 3) }));
  const options = (Array.isArray(v?.options) ? v.options : []).slice(0, MAX).map((o) => ({
    id: nextId++,
    name: text(o?.name, 40),
    scores: Object.fromEntries(
      criteria.map((c, i) => [c.id, int(Array.isArray(o?.scores) ? o.scores[i] : 3, 1, 5, 3)]),
    ),
  }));
  return { title: text(v?.title, 60), criteria, options };
}

function plain() {
  return {
    title: m.title,
    criteria: m.criteria.map((c) => ({ name: c.name, weight: c.weight })),
    options: m.options.map((o) => ({
      name: o.name,
      scores: m.criteria.map((c) => o.scores[c.id]),
    })),
  };
}

let m = load(EXAMPLE);
try {
  const saved = await dash.storage.get('matrix');
  if (saved !== undefined) m = load(saved);
} catch (err) {
  dash.log('could not read the matrix:', err.code ?? err);
}
let timer;
let clearTimer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('matrix', plain()).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const optName = (o) => o.name.trim() || `Option ${String(m.options.indexOf(o) + 1)}`;
const critName = (c) => c.name.trim() || `Criterion ${String(m.criteria.indexOf(c) + 1)}`;

function scoreOf(o) {
  const top = m.criteria.reduce((s, c) => s + c.weight * 5, 0);
  const got = m.criteria.reduce((s, c) => s + c.weight * (o.scores[c.id] ?? 3), 0);
  return top > 0 ? Math.round((got / top) * 100) : 0;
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

function nameInput(item, placeholder, label, onInput) {
  const input = document.createElement('input');
  input.maxLength = 40;
  input.value = item.name;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  input.addEventListener('input', () => {
    item.name = input.value.slice(0, 40);
    onInput();
  });
  return input;
}

function remove(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'x';
  b.textContent = '×';
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

// Only the totals and the winner change when a score or weight changes.
function drawTotals() {
  const scores = m.options.map(scoreOf);
  const top = Math.max(...scores, 0);
  const winners = m.options.filter((_, i) => scores[i] === top);
  table.querySelectorAll('tbody tr').forEach((tr, i) => {
    tr.classList.toggle('win', m.options.length > 1 && scores[i] === top);
    const total = tr.querySelector('.total');
    total.firstChild.textContent = `${String(scores[i])}%`;
    /** @type {HTMLElement} */ (total.querySelector('.meter span')).style.width =
      `${String(scores[i])}%`;
  });
  best.classList.toggle('has', m.options.length > 1);
  if (m.options.length < 2) best.textContent = 'Add at least two options to compare.';
  else if (winners.length > 1)
    best.textContent = `Tie at ${String(top)}%: ${winners.map(optName).join(', ')}`;
  else {
    const second = Math.max(...scores.filter((_, i) => m.options[i] !== winners[0]));
    best.textContent = `Best: ${optName(winners[0])}, ${String(top - second)} points ahead`;
  }
}

function draw(focus) {
  const head = document.createElement('thead');
  const hr = document.createElement('tr');
  const corner = document.createElement('th');
  corner.textContent = 'Option';
  hr.append(corner);
  m.criteria.forEach((c, i) => {
    const th = document.createElement('th');
    th.scope = 'col';
    const row = document.createElement('div');
    row.className = 'head-cell';
    row.append(
      nameInput(c, `Criterion ${String(i + 1)}`, `Criterion ${String(i + 1)} name`, () => {
        save();
      }),
    );
    const w = document.createElement('label');
    w.className = 'weight';
    w.title = 'Weight, 1 to 5';
    w.append(
      'W',
      select(c.weight, 1, 5, `Weight of ${critName(c)}`, (v) => {
        c.weight = v;
        save();
        drawTotals();
      }),
    );
    const under = document.createElement('div');
    under.className = 'head-cell';
    under.append(w);
    if (m.criteria.length > 1)
      under.append(
        remove(`Remove ${critName(c)}`, () => {
          m.criteria = m.criteria.filter((x) => x !== c);
          save();
          draw();
        }),
      );
    th.append(row, under);
    hr.append(th);
  });
  const totalHead = document.createElement('th');
  totalHead.textContent = 'Total';
  totalHead.style.textAlign = 'right';
  hr.append(totalHead, document.createElement('th'));
  head.append(hr);

  const body = document.createElement('tbody');
  m.options.forEach((o, i) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.append(
      nameInput(o, `Option ${String(i + 1)}`, `Option ${String(i + 1)} name`, () => {
        save();
        drawTotals();
      }),
    );
    tr.append(th);
    for (const c of m.criteria) {
      const td = document.createElement('td');
      td.append(
        select(o.scores[c.id] ?? 3, 1, 5, `${optName(o)}: ${critName(c)} score`, (v) => {
          o.scores[c.id] = v;
          save();
          drawTotals();
        }),
      );
      tr.append(td);
    }
    const total = document.createElement('td');
    total.className = 'total';
    const meter = document.createElement('div');
    meter.className = 'meter';
    meter.append(document.createElement('span'));
    total.append('0%', meter);
    const x = document.createElement('td');
    if (m.options.length > 1)
      x.append(
        remove(`Remove ${optName(o)}`, () => {
          m.options = m.options.filter((y) => y !== o);
          save();
          draw();
        }),
      );
    tr.append(total, x);
    body.append(tr);
  });
  table.replaceChildren(head, body);
  addOption.disabled = m.options.length >= MAX;
  addCriterion.disabled = m.criteria.length >= MAX;
  drawTotals();
  if (focus === 'option')
    /** @type {HTMLInputElement} */ (body.querySelector('tr:last-child input'))?.focus();
  if (focus === 'criterion')
    /** @type {HTMLInputElement} */ (head.querySelector('th:nth-last-child(3) input'))?.focus();
}

addOption.addEventListener('click', () => {
  if (m.options.length >= MAX) return;
  m.options.push({
    id: nextId++,
    name: '',
    scores: Object.fromEntries(m.criteria.map((c) => [c.id, 3])),
  });
  save();
  draw('option');
});

addCriterion.addEventListener('click', () => {
  if (m.criteria.length >= MAX) return;
  const c = { id: nextId++, name: '', weight: 3 };
  m.criteria.push(c);
  for (const o of m.options) o.scores[c.id] = 3;
  save();
  draw('criterion');
});

// Clearing asks once in the pane: the button turns into "Clear all?" for four seconds.
clearBtn.addEventListener('click', () => {
  if (!clearBtn.classList.contains('danger')) {
    clearBtn.classList.add('danger');
    clearBtn.textContent = 'Clear all?';
    clearTimer = setTimeout(() => {
      clearBtn.classList.remove('danger');
      clearBtn.textContent = 'Clear';
    }, 4000);
    return;
  }
  clearTimeout(clearTimer);
  clearBtn.classList.remove('danger');
  clearBtn.textContent = 'Clear';
  m = load(EMPTY);
  titleInput.value = '';
  save();
  draw();
  titleInput.focus();
});

titleInput.addEventListener('input', () => {
  m.title = titleInput.value.slice(0, 60);
  save();
});

titleInput.value = m.title;
draw();
