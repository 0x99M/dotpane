// This quarter's OKRs kept in dash.storage: up to three objectives with up to four key results
// each. Typing a key result's value updates its bar, the objective's score and the overall
// score; a line on every bar shows how much of the quarter has passed.
const list = document.getElementById('list');
const editButton = document.getElementById('edit');
const form = document.getElementById('add');
const titleInput = /** @type {HTMLInputElement} */ (document.getElementById('title'));
const MAX_OBJECTIVES = 3;
const MAX_KRS = 4;

const EXAMPLE = [
  {
    id: 1,
    title: 'Make onboarding effortless',
    krs: [
      { id: 2, name: 'Customer interviews', value: 8, target: 12, unit: '' },
      { id: 3, name: 'Activation rate', value: 34, target: 50, unit: '%' },
      { id: 4, name: 'Help articles rewritten', value: 9, target: 20, unit: '' },
    ],
  },
  {
    id: 5,
    title: 'Grow the newsletter',
    krs: [
      { id: 6, name: 'Subscribers', value: 1240, target: 2000, unit: '' },
      { id: 7, name: 'Issues sent', value: 7, target: 12, unit: '' },
    ],
  },
];

const num = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const pct = (p) => `${String(Math.round(p * 100))}%`;
const fmt = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

// Stored data comes back as whatever was saved; keep only well-formed objectives.
function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((o) => o && typeof o.title === 'string')
    .slice(0, MAX_OBJECTIVES)
    .map((o) => ({
      id: num(o.id, Math.random()),
      title: o.title.slice(0, 80),
      krs: (Array.isArray(o.krs) ? o.krs : [])
        .filter((k) => k && typeof k.name === 'string' && num(k.target) > 0)
        .slice(0, MAX_KRS)
        .map((k) => ({
          id: num(k.id, Math.random()),
          name: k.name.slice(0, 60),
          value: num(k.value),
          target: num(k.target),
          unit: typeof k.unit === 'string' ? k.unit.slice(0, 8) : '',
        })),
    }));
}

let objectives = [];
try {
  const saved = await dash.storage.get('objectives');
  objectives = saved === undefined ? clean(EXAMPLE) : clean(saved);
} catch (err) {
  dash.log('could not read the OKRs:', err.code ?? err);
}
let nextId = 1 + Math.max(0, ...objectives.flatMap((o) => [o.id, ...o.krs.map((k) => k.id)]));
let editing = false;
let armed = 0; // the objective whose delete button was pressed once
let timer;

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('objectives', objectives)
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function quarter(now = new Date()) {
  const q = Math.floor(now.getMonth() / 3);
  const start = new Date(now.getFullYear(), q * 3, 1);
  const end = new Date(now.getFullYear(), q * 3 + 3, 1);
  return {
    label: `Q${String(q + 1)} ${String(now.getFullYear())}`,
    elapsed: (now.getTime() - start.getTime()) / (end.getTime() - start.getTime()),
    daysLeft: Math.ceil((end.getTime() - now.getTime()) / 86_400_000),
  };
}

const progress = (kr) => Math.min(1, Math.max(0, kr.target > 0 ? kr.value / kr.target : 0));
const score = (o) =>
  o.krs.length === 0 ? 0 : o.krs.reduce((s, k) => s + progress(k), 0) / o.krs.length;

function renderHeader() {
  const q = quarter();
  document.getElementById('quarter').textContent = q.label;
  const scored = objectives.filter((o) => o.krs.length > 0);
  const overall = scored.length ? scored.reduce((s, o) => s + score(o), 0) / scored.length : 0;
  document.getElementById('score').textContent = scored.length
    ? `${pct(overall)} · ${String(q.daysLeft)} d left`
    : `${String(q.daysLeft)} d left`;
}

function button(text, label, onClick, className = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  if (className) b.className = className;
  b.addEventListener('click', onClick);
  return b;
}

function krRow(o, kr, elapsed) {
  const li = document.createElement('li');
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = kr.name;
  name.title = kr.name;

  const value = document.createElement('input');
  value.type = 'number';
  value.step = 'any';
  value.id = `v${String(kr.id)}`;
  value.value = String(kr.value);
  value.setAttribute('aria-label', `${kr.name}, current value`);
  const of = document.createElement('span');
  of.className = 'of';
  of.textContent = `/ ${fmt.format(kr.target)}${kr.unit}`;

  const track = document.createElement('div');
  track.className = 'track';
  const fill = document.createElement('div');
  const pace = document.createElement('div');
  pace.className = 'pace';
  pace.style.left = pct(elapsed);
  track.append(fill, pace);
  const paint = () => {
    const p = progress(kr);
    fill.className = p >= 1 ? 'fill done' : p + 0.1 >= elapsed ? 'fill' : 'fill behind';
    fill.style.width = pct(p);
    track.title = `${pct(p)} done, ${pct(elapsed)} of the quarter gone`;
  };
  paint();
  value.addEventListener('input', () => {
    const v = Number(value.value);
    if (value.value === '' || !Number.isFinite(v)) return;
    kr.value = v;
    paint();
    renderHeader();
    li.closest('section').querySelector('.pill').textContent = pct(score(o));
    save();
  });

  li.append(name, value, of);
  if (editing)
    li.append(
      button('×', `Remove ${kr.name}`, () => {
        o.krs = o.krs.filter((k) => k !== kr);
        save();
        render();
      }),
    );
  li.append(track);
  return li;
}

function krForm(o) {
  const f = document.createElement('form');
  f.className = 'kr-add';
  const name = document.createElement('input');
  name.maxLength = 60;
  name.placeholder = 'Key result';
  name.setAttribute('aria-label', `New key result for ${o.title}`);
  const target = document.createElement('input');
  target.type = 'number';
  target.min = '0';
  target.step = 'any';
  target.placeholder = 'Target';
  target.setAttribute('aria-label', 'Target');
  const unit = document.createElement('input');
  unit.maxLength = 8;
  unit.placeholder = 'Unit';
  unit.setAttribute('aria-label', 'Unit, such as % or €');
  const add = document.createElement('button');
  add.type = 'submit';
  add.textContent = 'Add';
  f.append(name, target, unit, add);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = Number(target.value);
    if (name.value.trim() === '' || !(t > 0)) {
      (name.value.trim() === '' ? name : target).focus();
      return;
    }
    o.krs.push({
      id: nextId++,
      name: name.value.trim().slice(0, 60),
      value: 0,
      target: t,
      unit: unit.value.trim().slice(0, 8),
    });
    save();
    render(`n${String(o.id)}`);
  });
  name.id = `n${String(o.id)}`;
  return f;
}

function render(focusId) {
  const { elapsed } = quarter();
  renderHeader();
  editButton.setAttribute('aria-pressed', String(editing));
  editButton.textContent = editing ? 'Done' : 'Edit';
  form.hidden = !editing || objectives.length >= MAX_OBJECTIVES;
  document.getElementById('empty').hidden = objectives.length > 0;
  list.replaceChildren(
    ...objectives.map((o) => {
      const section = document.createElement('section');
      const head = document.createElement('h3');
      const title = document.createElement('span');
      title.textContent = o.title;
      title.title = o.title;
      const pill = document.createElement('span');
      pill.className = 'pill';
      pill.textContent = o.krs.length ? pct(score(o)) : '–';
      head.append(title, pill);
      if (editing)
        head.append(
          button(
            armed === o.id ? 'Delete?' : '×',
            armed === o.id ? `Press again to delete ${o.title}` : `Delete ${o.title}`,
            () => {
              if (armed !== o.id) {
                armed = o.id;
                render(`d${String(o.id)}`);
                return;
              }
              objectives = objectives.filter((x) => x !== o);
              armed = 0;
              save();
              render();
            },
            armed === o.id ? 'danger' : '',
          ),
        );
      const del = head.querySelector('button');
      if (del) del.id = `d${String(o.id)}`;
      const ul = document.createElement('ul');
      ul.append(...o.krs.map((kr) => krRow(o, kr, elapsed)));
      section.append(head, ul);
      if (editing && o.krs.length < MAX_KRS) section.append(krForm(o));
      return section;
    }),
  );
  if (focusId) document.getElementById(focusId)?.focus();
}

editButton.addEventListener('click', () => {
  editing = !editing;
  armed = 0;
  render();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const title = titleInput.value.trim();
  if (title === '' || objectives.length >= MAX_OBJECTIVES) return;
  const o = { id: nextId++, title: title.slice(0, 80), krs: [] };
  objectives.push(o);
  titleInput.value = '';
  save();
  render(`n${String(o.id)}`);
});

if (objectives.length === 0) editing = true;
render();
