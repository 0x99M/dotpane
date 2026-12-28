// A week of meals: one field per meal for each day, Monday first. Kept in dash.storage as
// { "YYYY-MM-DD": { meal: text } } for the last eight and the next four weeks.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const KEEP_BACK = 56;
const KEEP_AHEAD = 28;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });

function mealsFrom(props) {
  const raw = Array.isArray(props.meals) ? props.meals : [];
  const names = raw.map((m) => String(m).trim().slice(0, 24)).filter((m) => m !== '');
  const out = [...new Set(names)].slice(0, 4);
  return out.length > 0 ? out : ['Lunch', 'Dinner'];
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [day, meals] of Object.entries(value)) {
    if (!DATE.test(day) || meals === null || typeof meals !== 'object') continue;
    const row = {};
    for (const [meal, text] of Object.entries(meals))
      if (typeof text === 'string' && text.trim() !== '')
        row[meal.slice(0, 24)] = text.slice(0, 60);
    if (Object.keys(row).length > 0) out[day] = row;
  }
  return out;
}

let meals = mealsFrom(dash.props);
let plan = {};
try {
  plan = clean(await dash.storage.get('plan'));
} catch (err) {
  dash.log('could not read the plan:', err.code ?? err);
}
let monday = mondayOf(today());
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const now = today();
    const from = dayKey(addDays(now, -KEEP_BACK));
    const to = dayKey(addDays(now, KEEP_AHEAD));
    plan = Object.fromEntries(Object.entries(plan).filter(([d]) => d >= from && d <= to));
    dash.storage.set('plan', plan).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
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

function countPlanned() {
  let filled = 0;
  for (let i = 0; i < 7; i += 1) {
    const row = plan[dayKey(addDays(monday, i))] ?? {};
    for (const m of meals) if ((row[m] ?? '').trim() !== '') filled += 1;
  }
  $('count').textContent = `${filled} of ${meals.length * 7} meals planned`;
}

function render() {
  const now = dayKey(today());
  const sunday = addDays(monday, 6);
  $('week').textContent = `${fmtShort.format(monday)} – ${fmtShort.format(sunday)}`;
  $('now').hidden = dayKey(monday) === dayKey(mondayOf(today()));
  $('days').replaceChildren(
    ...Array.from({ length: 7 }, (_, i) => {
      const d = addDays(monday, i);
      const key = dayKey(d);
      const li = document.createElement('li');
      if (key === now) li.className = 'today';
      const label = document.createElement('div');
      label.className = 'day';
      label.textContent = fmtDay.format(d);
      const small = document.createElement('small');
      small.textContent = key === now ? 'Today' : String(d.getDate());
      label.append(small);
      const box = document.createElement('div');
      box.className = 'meals';
      for (const meal of meals) {
        const input = document.createElement('input');
        input.maxLength = 60;
        input.placeholder = meal;
        input.value = plan[key]?.[meal] ?? '';
        input.setAttribute('aria-label', `${fmtLong.format(d)} ${meal.toLowerCase()}`);
        input.addEventListener('input', () => {
          setDay(key, withMeal(key, meal, input.value));
          countPlanned();
          save();
        });
        box.append(input);
      }
      li.append(label, box);
      return li;
    }),
  );
  countPlanned();
}

$('prev').addEventListener('click', () => {
  monday = addDays(monday, -7);
  render();
});
$('next').addEventListener('click', () => {
  monday = addDays(monday, 7);
  render();
});
$('now').addEventListener('click', () => {
  monday = mondayOf(today());
  render();
  $('next').focus();
});

// Move the Today mark just after midnight.
function atMidnight() {
  setTimeout(
    () => {
      if (document.activeElement?.tagName !== 'INPUT') render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  meals = mealsFrom(props);
  render();
});
render();
atMidnight();
