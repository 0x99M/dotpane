// Today's food and calories against a daily target from the props. The list is kept in
// dash.storage with its date, so a new day starts empty after midnight. No network.
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_ITEMS = 60;
const $ = (id) => document.getElementById(id);
const food = /** @type {HTMLInputElement} */ ($('food'));
const kcalIn = /** @type {HTMLInputElement} */ ($('kcal'));
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmt = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});

const targetOf = (props) => {
  const n = Number(props.target);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(Math.round(n), 500), 10000) : 2000;
};

function clean(value) {
  if (!value || typeof value !== 'object' || !DATE.test(String(value.day))) return null;
  const items = Array.isArray(value.items) ? value.items : [];
  return {
    day: String(value.day),
    items: items
      .filter((i) => i && typeof i.name === 'string' && Number.isFinite(i.kcal) && i.kcal >= 0)
      .map((i) => ({ name: i.name.slice(0, 60), kcal: Math.min(Math.round(i.kcal), 5000) }))
      .slice(0, MAX_ITEMS),
  };
}

let target = targetOf(dash.props);
let log = { day: dayKey(new Date()), items: [] };
try {
  const saved = clean(await dash.storage.get('today'));
  if (saved && saved.day === log.day) log = saved;
} catch (err) {
  dash.log('could not read today:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('today', log).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 500);
}

// A list from an earlier day is put aside when the date changes.
function freshDay() {
  const today = dayKey(new Date());
  if (log.day !== today) log = { day: today, items: [] };
}

function render(focus) {
  freshDay();
  const total = log.items.reduce((sum, i) => sum + i.kcal, 0);
  const left = target - total;
  $('day').textContent = fmtDay.format(new Date());
  $('total').textContent = `${fmt.format(total)} / ${fmt.format(target)} kcal`;
  $('left').textContent = fmt.format(Math.abs(left));
  $('leftLabel').textContent = left >= 0 ? 'kcal left' : 'kcal over';
  document.querySelector('.pane').classList.toggle('over', left < 0);
  const share = Math.min(100, Math.round((total / target) * 100));
  $('fill').style.width = `${share}%`;
  $('bar').setAttribute('aria-valuenow', String(share));
  $('empty').hidden = log.items.length > 0;
  /** @type {HTMLButtonElement | undefined} */
  let next;
  $('list').replaceChildren(
    ...log.items.map((item, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.dataset.dashPrivate = '';
      name.textContent = item.name;
      const kcal = document.createElement('span');
      kcal.className = 'kcal';
      kcal.textContent = fmt.format(item.kcal);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${item.name}`);
      remove.addEventListener('click', () => {
        log.items.splice(i, 1);
        save();
        render(i);
      });
      if (focus === i || (focus === log.items.length && i === log.items.length - 1)) next = remove;
      li.append(name, kcal, remove);
      return li;
    }),
  );
  if (typeof focus === 'number') (next ?? food).focus();
}

function add() {
  const name = food.value.trim().slice(0, 60);
  const kcal = Number(kcalIn.value);
  const okName = name !== '';
  const okKcal = kcalIn.value.trim() !== '' && Number.isFinite(kcal) && kcal >= 0 && kcal <= 5000;
  food.setAttribute('aria-invalid', String(!okName));
  kcalIn.setAttribute('aria-invalid', String(!okKcal));
  if (!okName) return food.focus();
  if (!okKcal) return kcalIn.focus();
  freshDay();
  if (log.items.length >= MAX_ITEMS) log.items.shift();
  log.items.push({ name, kcal: Math.round(kcal) });
  food.value = '';
  kcalIn.value = '';
  save();
  render();
  food.focus();
}

$('addBtn').addEventListener('click', add);
for (const input of [food, kcalIn])
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });

function atMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    next.getTime() - now.getTime() + 1000,
  );
}

dash.onProps((props) => {
  target = targetOf(props);
  render();
});
render();
atMidnight();
