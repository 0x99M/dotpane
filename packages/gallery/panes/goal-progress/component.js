// Up to four goals with a number to reach. Each has a progress bar moved with + and − (by a
// step that fits the target) or by typing the value. Goals are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_GOALS = 4;
const LIMIT = 1e9;
const fmt = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

const amount = (v, min = 0) => {
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) && n >= min && n <= LIMIT ? n : null;
};
// 1 for small targets, 10 for targets in the thousands, and so on.
const stepFor = (target) => Math.max(1, 10 ** (Math.floor(Math.log10(target)) - 2));

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((g) => g !== null && typeof g === 'object' && typeof g.name === 'string')
    .map((g) => ({
      id: Number.isSafeInteger(g.id) ? g.id : 0,
      name: g.name.trim().slice(0, 40),
      target: amount(g.target, 0.01) ?? 0,
      current: amount(g.current) ?? 0,
    }))
    .filter((g) => g.name !== '' && g.target > 0)
    .slice(0, MAX_GOALS)
    .map((g, i) => ({ ...g, id: g.id || i + 1 }));
}

let goals = [];
try {
  goals = clean(await dash.storage.get('goals'));
} catch (err) {
  dash.log('could not read goals:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('goals', goals).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function update(goal, value, focusKey) {
  goal.current = Math.min(Math.max(Math.round(value * 100) / 100, 0), LIMIT);
  save();
  render(focusKey);
}

function button(text, label, onClick, className = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function render(focusKey) {
  /** @type {HTMLElement | undefined} */
  let focus;
  const done = goals.filter((g) => g.current >= g.target).length;
  $('summary').textContent = goals.length > 0 ? `${done} of ${goals.length} reached` : '';
  $('empty').hidden = goals.length > 0;
  $('form').hidden = goals.length >= MAX_GOALS;
  $('list').replaceChildren(
    ...goals.map((g) => {
      const li = document.createElement('li');
      const pct = Math.min(g.current / g.target, 1);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = g.name;
      name.dataset.dashPrivate = '';
      const value = document.createElement('span');
      value.className = 'value';
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.value = String(g.current);
      input.setAttribute('aria-label', `${g.name}, progress`);
      input.addEventListener('change', () => {
        const n = amount(input.value);
        if (n === null) input.value = String(g.current);
        else update(g, n, `in${g.id}`);
      });
      const of = document.createElement('span');
      of.textContent = ` / ${fmt.format(g.target)}`;
      value.append(input, of);

      const track = document.createElement('div');
      track.className = 'track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', g.name);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', String(g.target));
      track.setAttribute('aria-valuenow', String(Math.min(g.current, g.target)));
      const fill = document.createElement('div');
      fill.className = pct >= 1 ? 'fill done' : 'fill';
      fill.style.width = `${pct * 100}%`;
      track.append(fill);
      const pctText = document.createElement('span');
      pctText.className = 'pct';
      pctText.textContent = pct >= 1 ? 'Done' : `${Math.floor(pct * 100)}%`;

      const step = stepFor(g.target);
      const minus = button('−', `Take ${fmt.format(step)} off ${g.name}`, () =>
        update(g, g.current - step, `m${g.id}`),
      );
      const plus = button('+', `Add ${fmt.format(step)} to ${g.name}`, () =>
        update(g, g.current + step, `p${g.id}`),
      );
      const remove = button(
        '×',
        `Delete goal ${g.name}`,
        () => {
          goals = goals.filter((o) => o !== g);
          save();
          render();
          $('name').focus();
        },
        'remove',
      );
      if (focusKey === `in${g.id}`) focus = input;
      if (focusKey === `m${g.id}`) focus = minus;
      if (focusKey === `p${g.id}`) focus = plus;
      const controls = document.createElement('span');
      controls.className = 'controls';
      controls.append(minus, plus, remove);
      li.append(name, value, track, pctText, controls);
      return li;
    }),
  );
  focus?.focus();
}

function add() {
  const name = $('name').value.trim().slice(0, 40);
  const target = amount($('target').value, 0.01);
  if (name === '') return $('name').focus();
  if (target === null) return $('target').focus();
  if (goals.length >= MAX_GOALS) return;
  goals.push({ id: Math.max(0, ...goals.map((g) => g.id)) + 1, name, target, current: 0 });
  $('name').value = '';
  $('target').value = '';
  save();
  render();
  if (goals.length < MAX_GOALS) $('name').focus();
}

$('add').addEventListener('click', add);
for (const id of ['name', 'target'])
  $(id).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });
render();
