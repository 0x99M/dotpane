// A week of meals planned from a recipe library, with the shopping list worked out from the
// recipes in the week and saved weeks to repeat. Everything lives in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_RECIPES = 40;
const MAX_LINES = 20;
const MAX_TEMPLATES = 6;
const UNITS = {
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  ml: 'ml',
  l: 'l',
  tsp: 'tsp',
  tbsp: 'tbsp',
  cup: 'cup',
  cups: 'cup',
  oz: 'oz',
  lb: 'lb',
  can: 'can',
  cans: 'can',
  tin: 'tin',
  tins: 'tin',
  clove: 'clove',
  cloves: 'clove',
  pack: 'pack',
  packs: 'pack',
  slice: 'slice',
  slices: 'slice',
  bunch: 'bunch',
};

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric' });
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const norm = (s) => s.trim().toLowerCase();
function opt(label, value) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

function mealsFrom(props) {
  const raw = Array.isArray(props.meals) ? props.meals : [];
  const names = raw.map((m) => String(m).trim().slice(0, 24)).filter((m) => m !== '');
  const out = [...new Set(names)].slice(0, 4);
  return out.length > 0 ? out : ['Lunch', 'Dinner'];
}
function cleanRow(meals) {
  const row = {};
  if (!isObj(meals)) return row;
  for (const [meal, text] of Object.entries(meals))
    if (typeof text === 'string' && text.trim() !== '') row[meal.slice(0, 24)] = text.slice(0, 60);
  return row;
}
function cleanPlan(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [day, meals] of Object.entries(value)) {
    const row = cleanRow(meals);
    if (DATE.test(day) && Object.keys(row).length > 0) out[day] = row;
  }
  return out;
}
function cleanRecipes(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r) => isObj(r) && str(r.name, 40) !== '')
    .map((r, i) => ({
      id: Number.isFinite(r.id) ? r.id : i + 1,
      name: str(r.name, 40),
      lines: (Array.isArray(r.lines) ? r.lines : [])
        .map((l) => str(l, 60))
        .filter((l) => l !== '')
        .slice(0, MAX_LINES),
    }))
    .slice(0, MAX_RECIPES);
}
function cleanTemplates(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => isObj(t) && str(t.name, 30) !== '' && Array.isArray(t.days))
    .map((t) => ({ name: str(t.name, 30), days: t.days.slice(0, 7).map(cleanRow) }))
    .slice(0, MAX_TEMPLATES);
}
function cleanGot(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [week, keys] of Object.entries(value))
    if (DATE.test(week) && Array.isArray(keys))
      out[week] = keys.filter((k) => typeof k === 'string').slice(0, 200);
  return out;
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}

let meals = mealsFrom(dash.props);
let plan = cleanPlan(await read('plan'));
let recipes = cleanRecipes(await read('recipes'));
let templates = cleanTemplates(await read('templates'));
let got = cleanGot(await read('got'));
let monday = mondayOf(today());
let view = 'week';
let editing = recipes[0]?.id ?? 0;
const timers = {};

function save(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    const now = today();
    let value;
    if (key === 'plan') {
      const from = dayKey(addDays(now, -84));
      plan = Object.fromEntries(Object.entries(plan).filter(([d]) => d >= from));
      value = plan;
    } else if (key === 'got') {
      const from = dayKey(addDays(mondayOf(now), -42));
      got = Object.fromEntries(Object.entries(got).filter(([w]) => w >= from));
      value = got;
    } else value = key === 'recipes' ? recipes : templates;
    dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Two presses within three seconds for anything that throws work away.
function twoStep(button, ask, action) {
  if (button.dataset.armed === '1') {
    button.dataset.armed = '';
    action();
    return;
  }
  const old = button.textContent;
  button.dataset.armed = '1';
  button.textContent = ask;
  setTimeout(() => {
    button.dataset.armed = '';
    if (button.textContent === ask) button.textContent = old;
  }, 3000);
}

// Set one day's meals; a day with no meals is left out.
function setDay(key, row) {
  const rest = Object.entries(plan).filter(([d]) => d !== key);
  if (Object.keys(row).length > 0) rest.push([key, row]);
  plan = Object.fromEntries(rest);
}
const withMeal = (key, meal, text) =>
  Object.fromEntries(
    Object.entries({ ...plan[key], [meal]: text }).filter(([, t]) => t.trim() !== ''),
  );

const recipeByName = () => new Map(recipes.map((r) => [norm(r.name), r]));
const weekDays = () => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

function renderWeek() {
  const known = recipeByName();
  const now = dayKey(today());
  const grid = $('grid');
  grid.style.gridTemplateColumns = `auto repeat(${meals.length}, minmax(90px, 1fr))`;
  const nodes = [document.createElement('span')];
  for (const meal of meals) {
    const h = document.createElement('span');
    h.className = 'head';
    h.textContent = meal;
    nodes.push(h);
  }
  for (const d of weekDays()) {
    const key = dayKey(d);
    const label = document.createElement('span');
    label.className = key === now ? 'day today' : 'day';
    label.textContent = fmtDay.format(d);
    nodes.push(label);
    for (const meal of meals) {
      const cell = document.createElement('div');
      const input = document.createElement('input');
      input.maxLength = 60;
      input.value = plan[key]?.[meal] ?? '';
      input.setAttribute('list', 'recipe-names');
      input.setAttribute('aria-label', `${fmtDay.format(d)} ${meal}`);
      const mark = () => {
        cell.className = known.has(norm(input.value)) ? 'cell known' : 'cell';
        cell.title = known.has(norm(input.value)) ? 'From your recipes' : '';
      };
      input.addEventListener('input', () => {
        setDay(key, withMeal(key, meal, input.value));
        mark();
        save('plan');
      });
      mark();
      cell.append(input);
      nodes.push(cell);
    }
  }
  grid.replaceChildren(...nodes);
  $('recipe-names').replaceChildren(
    ...recipes.map((r) => {
      const o = document.createElement('option');
      o.value = r.name;
      return o;
    }),
  );
  const select = $('repeat');
  const chosen = select.value;
  select.replaceChildren(
    opt('Copy last week', 'last'),
    ...templates.map((t) => opt(`Week: ${t.name}`, `t:${t.name}`)),
  );
  if ([...select.options].some((o) => o.value === chosen)) select.value = chosen;
  $('drop').hidden = !select.value.startsWith('t:');
}

function weekRows() {
  return weekDays().map((d) => ({ ...plan[dayKey(d)] }));
}

function applyRows(rows) {
  weekDays().forEach((d, i) => setDay(dayKey(d), cleanRow(rows[i])));
  save('plan');
  render();
}

$('repeat').addEventListener('change', () => {
  $('drop').hidden = !$('repeat').value.startsWith('t:');
});
$('apply').addEventListener('click', () => {
  const choice = $('repeat').value;
  const rows =
    choice === 'last'
      ? weekDays().map((d) => ({ ...plan[dayKey(addDays(d, -7))] }))
      : (templates.find((t) => `t:${t.name}` === choice)?.days ?? []);
  const filled = weekRows().reduce((n, r) => n + Object.keys(r).length, 0);
  if (filled === 0) applyRows(rows);
  else twoStep($('apply'), `Replace ${filled}?`, () => applyRows(rows));
});
$('drop').addEventListener('click', () => {
  const choice = $('repeat').value;
  twoStep($('drop'), 'Sure?', () => {
    templates = templates.filter((t) => `t:${t.name}` !== choice);
    save('templates');
    render();
  });
});
$('tsave').addEventListener('click', () => {
  const name = str($('tname').value, 30);
  if (name === '') {
    $('tname').focus();
    return;
  }
  const rest = templates.filter((t) => t.name !== name);
  if (rest.length >= MAX_TEMPLATES) rest.shift();
  templates = [...rest, { name, days: weekRows() }];
  $('tname').value = '';
  save('templates');
  render();
  $('repeat').value = `t:${name}`;
  $('drop').hidden = false;
});

function renderRecipes() {
  const usedIn = new Map();
  for (const row of Object.values(plan))
    for (const text of Object.values(row))
      usedIn.set(norm(text), (usedIn.get(norm(text)) ?? 0) + 1);
  const list = recipes.map((r) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = r.name;
    b.setAttribute('aria-current', String(r.id === editing));
    b.addEventListener('click', () => {
      editing = r.id;
      renderRecipes();
    });
    li.append(b);
    return li;
  });
  if (list.length === 0) {
    const li = document.createElement('li');
    li.className = 'note';
    li.textContent = 'No recipes yet. Add your first one.';
    list.push(li);
  }
  $('rlist').replaceChildren(...list);
  const r = recipes.find((x) => x.id === editing);
  $('rname').value = r?.name ?? '';
  $('rlines').value = r ? r.lines.join('\n') : '';
  $('rdel').hidden = !r;
  const uses = r ? (usedIn.get(norm(r.name)) ?? 0) : 0;
  $('rnote').textContent = r
    ? `In the plan ${uses} time${uses === 1 ? '' : 's'}`
    : `${recipes.length} of ${MAX_RECIPES} recipes`;
}

$('rform').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('rname').value, 40);
  if (name === '') {
    $('rname').focus();
    return;
  }
  const lines = String($('rlines').value)
    .split('\n')
    .map((l) => str(l, 60))
    .filter((l) => l !== '')
    .slice(0, MAX_LINES);
  const same = recipes.find((x) => norm(x.name) === norm(name) && x.id !== editing);
  const r = recipes.find((x) => x.id === editing) ?? same;
  if (r) Object.assign(r, { name, lines });
  else if (recipes.length >= MAX_RECIPES) {
    $('rnote').textContent = `Up to ${MAX_RECIPES} recipes; delete one first.`;
    return;
  } else {
    editing = Math.max(0, ...recipes.map((x) => x.id)) + 1;
    recipes.push({ id: editing, name, lines });
  }
  recipes.sort((a, b) => a.name.localeCompare(b.name));
  save('recipes');
  renderRecipes();
  $('rnote').textContent = 'Saved';
});
$('rnew').addEventListener('click', () => {
  editing = 0;
  renderRecipes();
  $('rname').focus();
});
$('rdel').addEventListener('click', () =>
  twoStep($('rdel'), 'Sure?', () => {
    recipes = recipes.filter((x) => x.id !== editing);
    editing = recipes[0]?.id ?? 0;
    save('recipes');
    renderRecipes();
  }),
);

// "200 g pasta", "2 cans tomatoes", "1/2 tsp salt", "Basil" -> quantity, unit and name.
function parseLine(line) {
  let rest = line.trim();
  let qty = null;
  const m = /^(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+))?\s*(.*)$/u.exec(rest);
  if (m) {
    qty = Number(m[1].replace(',', '.')) / (m[2] ? Number(m[2]) || 1 : 1);
    rest = m[3];
  }
  let unit = '';
  const w = /^([a-z]+)\.?\s+(.+)$/iu.exec(rest);
  if (qty !== null && w && UNITS[w[1].toLowerCase()]) {
    unit = UNITS[w[1].toLowerCase()];
    rest = w[2];
  }
  rest = rest.replace(/^of\s+/iu, '').trim();
  return { qty, unit, name: rest === '' ? line.trim() : rest };
}

const fmtQty = (n) => String(Math.round(n * 100) / 100);

function renderShop() {
  const known = recipeByName();
  const items = new Map();
  const other = new Set();
  let fromRecipes = 0;
  for (const d of weekDays())
    for (const text of Object.values(plan[dayKey(d)] ?? {})) {
      const r = known.get(norm(text));
      if (!r) {
        other.add(text.trim());
        continue;
      }
      fromRecipes += 1;
      for (const line of r.lines) {
        const p = parseLine(line);
        const key = `${norm(p.name)}|${p.unit}`;
        const item = items.get(key) ?? {
          key,
          name: p.name,
          unit: p.unit,
          qty: 0,
          some: 0,
          from: new Set(),
        };
        if (p.qty === null) item.some += 1;
        else item.qty += p.qty;
        item.from.add(r.name);
        items.set(key, item);
      }
    }
  const week = dayKey(monday);
  const ticked = new Set(got[week] ?? []);
  const sorted = [...items.values()].sort(
    (a, b) => Number(ticked.has(a.key)) - Number(ticked.has(b.key)) || a.name.localeCompare(b.name),
  );
  const left = sorted.filter((i) => !ticked.has(i.key)).length;
  $('shead').textContent =
    sorted.length > 0
      ? `${left} of ${sorted.length} to buy, from ${fromRecipes} planned meal${fromRecipes === 1 ? '' : 's'} with a recipe`
      : 'Plan meals that match a recipe and their ingredients show up here.';
  $('slist').replaceChildren(
    ...sorted.map((item, i) => {
      const li = document.createElement('li');
      li.className = ticked.has(item.key) ? 'got' : '';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `s${i}`;
      box.checked = ticked.has(item.key);
      box.addEventListener('change', () => {
        const set = new Set(got[week] ?? []);
        if (box.checked) set.add(item.key);
        else set.delete(item.key);
        got[week] = [...set];
        save('got');
        renderShop();
        $(`s${i}`)?.focus();
      });
      const label = document.createElement('label');
      label.htmlFor = box.id;
      const qty = document.createElement('span');
      qty.className = 'qty';
      const amount = item.qty > 0 ? `${fmtQty(item.qty)}${item.unit ? ` ${item.unit}` : ''} ` : '';
      qty.textContent = amount;
      const from = document.createElement('span');
      from.className = 'from';
      from.textContent = `For ${[...item.from].join(', ')}`;
      label.append(qty, item.name, from);
      li.append(box, label);
      return li;
    }),
  );
  $('sother').textContent =
    other.size > 0 ? `Not from a recipe: ${[...other].slice(0, 8).join(', ')}` : '';
}

function render() {
  $('week').textContent = `${fmtShort.format(monday)} – ${fmtShort.format(addDays(monday, 6))}`;
  $('nav').hidden = view === 'recipes';
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  $('v-week').hidden = view !== 'week';
  $('v-recipes').hidden = view !== 'recipes';
  $('v-shop').hidden = view !== 'shop';
  if (view === 'week') renderWeek();
  else if (view === 'recipes') renderRecipes();
  else renderShop();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'week';
    render();
  });
$('prev').addEventListener('click', () => {
  monday = addDays(monday, -7);
  render();
});
$('next').addEventListener('click', () => {
  monday = addDays(monday, 7);
  render();
});

dash.onProps((props) => {
  meals = mealsFrom(props);
  render();
});
render();
