// A gift planner kept in dash.storage: gifts with a price and a status (idea, bought, wrapped,
// given), budgets per person and per occasion, occasion dates with days to go, and totals.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}/u;
const STATES = ['idea', 'bought', 'wrapped', 'given'];
const LABEL = { idea: 'Idea', bought: 'Bought', wrapped: 'Wrapped', given: 'Given' };
const MAX = 200;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const money = (v) => (Number.isFinite(v) && v >= 0 && v <= 1e6 ? Math.round(v * 100) / 100 : 0);
const day = (v) => (typeof v === 'string' && DATE.test(v) ? v.slice(0, 10) : '');

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

function cleanGifts(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => isObj(x) && str(x.idea, 60) !== '' && str(x.person, 30) !== '')
    .map((x, i) => ({
      id: Number.isFinite(x.id) ? x.id : i + 1,
      idea: str(x.idea, 60),
      person: str(x.person, 30),
      occasion: str(x.occasion, 30),
      price: money(x.price),
      state: STATES.includes(x.state) ? x.state : 'idea',
    }))
    .slice(0, MAX);
}
function cleanOccasions(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((o) => isObj(o) && str(o.name, 30) !== '' && day(o.date) !== '')
    .map((o) => ({
      name: str(o.name, 30),
      date: day(o.date),
      yearly: o.yearly !== false,
      budget: money(o.budget),
    }))
    .slice(0, 40);
}
function cleanBudgets(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [k, v] of Object.entries(value).slice(0, 60))
    if (str(k, 30) !== '' && money(v) > 0) out[str(k, 30)] = money(v);
  return out;
}

const CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'AUD',
  'NZD',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'JPY',
  'INR',
  'SGD',
  'ZAR',
  'BRL',
  'MXN',
];
let fmt = formatter(dash.props.currency);
function formatter(c) {
  const currency = CURRENCIES.includes(String(c)) ? String(c) : 'USD';
  return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 2 });
}

let gifts = [];
let occasions = [];
let budgets = {};
try {
  gifts = cleanGifts(await dash.storage.get('gifts'));
  occasions = cleanOccasions(await dash.storage.get('occasions'));
  budgets = cleanBudgets(await dash.storage.get('budgets'));
} catch (err) {
  dash.log('could not read gifts:', err.code ?? err);
}
let view = 'occasions';
let editing = 0;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    Promise.all([
      dash.storage.set('gifts', gifts),
      dash.storage.set('occasions', occasions),
      dash.storage.set('budgets', budgets),
    ]).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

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
// Two presses to delete, as the sandbox has no confirm().
function armed(b, text, onSure) {
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = text;
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = text;
  onSure();
}

const spentOf = (list) => list.filter((x) => x.state !== 'idea').reduce((s, x) => s + x.price, 0);
const plannedOf = (list) => list.reduce((s, x) => s + x.price, 0);

// The next date of an occasion: yearly ones roll on to next year once passed.
function nextOf(o) {
  const d = parseDay(o.date);
  if (!o.yearly) return d;
  const now = today();
  const t = new Date(now.getFullYear(), d.getMonth(), d.getDate());
  return t < now ? new Date(now.getFullYear() + 1, d.getMonth(), d.getDate()) : t;
}
const daysTo = (o) => between(today(), nextOf(o));
function whenText(o) {
  const n = daysTo(o);
  if (n < 0) return `passed ${plural(-n, 'day')} ago`;
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  return `in ${n} days`;
}

// Spent (bought or later) in ink, open ideas in pale lime, with the budget as the full width.
function bar(list, budget, what) {
  const spent = spentOf(list);
  const planned = plannedOf(list);
  const top = Math.max(budget, planned, 1);
  const wrap = el('div', 'bar');
  wrap.setAttribute('role', 'img');
  const over = budget > 0 && planned > budget;
  wrap.setAttribute(
    'aria-label',
    `${what}: ${fmt.format(spent)} spent, ${fmt.format(planned)} planned${budget > 0 ? ` of ${fmt.format(budget)}` : ''}`,
  );
  const plan = el('span', 'plan');
  plan.style.width = `${(planned / top) * 100}%`;
  const fill = el('span', 'spent');
  fill.style.width = `${(spent / top) * 100}%`;
  wrap.append(plan, fill);
  if (budget > 0 && budget < top) {
    const mark = el('span', 'mark');
    mark.style.left = `${(budget / top) * 100}%`;
    wrap.append(mark);
  }
  const text = el(
    'span',
    over ? 'money over' : 'money',
    budget > 0
      ? `${fmt.format(spent)} spent · ${fmt.format(budget)} budget · ${over ? `plans ${fmt.format(planned - budget)} over` : `${fmt.format(budget - planned)} free`}`
      : `${fmt.format(spent)} spent of ${fmt.format(planned)} planned`,
  );
  const box = el('div', 'budget');
  box.append(wrap, text);
  return box;
}

function giftRow(x, sub) {
  const li = el('li', x.state);
  const pick = btn(x.idea, 'pick', () => pickGift(x.id), `Edit ${x.idea}`);
  pick.setAttribute('aria-current', String(x.id === editing));
  const next = STATES[(STATES.indexOf(x.state) + 1) % STATES.length];
  const state = btn(
    LABEL[x.state],
    `state ${x.state}`,
    () => {
      x.state = next;
      save();
      render();
      $(`s${x.id}`)?.focus();
    },
    `${x.idea}: ${LABEL[x.state]}. Mark as ${LABEL[next]}`,
  );
  state.id = `s${x.id}`;
  li.append(
    pick,
    el('span', 'price', x.price > 0 ? fmt.format(x.price) : '–'),
    state,
    el('span', 'sub', sub),
  );
  return li;
}

function renderOccasions() {
  const nodes = [];
  const known = new Set(occasions.map((o) => o.name));
  const sorted = [...occasions].sort((a, b) => {
    const da = daysTo(a);
    const db = daysTo(b);
    return (da < 0 ? 1e6 - da : da) - (db < 0 ? 1e6 - db : db);
  });
  for (const o of sorted) {
    const list = gifts.filter((x) => x.occasion === o.name);
    const head = el('div', `ohead${daysTo(o) >= 0 && daysTo(o) <= 14 ? ' near' : ''}`);
    const name = btn(o.name, 'oname', () => fillOccasion(o), `Edit occasion ${o.name}`);
    const del = btn(
      '×',
      'x',
      () =>
        armed(del, '×', () => {
          occasions = occasions.filter((y) => y !== o);
          save();
          render();
        }),
      `Delete occasion ${o.name}`,
    );
    head.append(
      name,
      el(
        'span',
        'when',
        `${fmtDay.format(nextOf(o))} · ${whenText(o)}${o.yearly ? '' : ' · once'}`,
      ),
      del,
    );
    nodes.push(head, bar(list, o.budget, o.name));
    const open = list.filter((x) => x.state === 'idea').length;
    if (list.length > 0) {
      const ul = el('ul');
      ul.append(
        ...list.sort((a, b) => a.person.localeCompare(b.person)).map((x) => giftRow(x, x.person)),
      );
      nodes.push(ul);
      if (open > 0)
        nodes.push(el('p', 'note tight', `${plural(open, 'gift')} still only an idea.`));
    } else nodes.push(el('p', 'note tight', 'No gifts yet for this occasion.'));
  }
  const other = gifts.filter((x) => !known.has(x.occasion));
  if (other.length > 0) {
    nodes.push(el('div', 'ohead', 'Other gifts'));
    const ul = el('ul');
    ul.append(...other.map((x) => giftRow(x, [x.person, x.occasion].filter(Boolean).join(' · '))));
    nodes.push(ul);
  }
  if (nodes.length === 0) nodes.push(el('p', 'note', 'Add an occasion and a gift with the forms.'));
  return nodes;
}

const peopleOf = () =>
  [...new Set([...gifts.map((x) => x.person), ...Object.keys(budgets)])].sort((a, b) =>
    a.localeCompare(b),
  );

function renderPeople() {
  const nodes = [];
  for (const person of peopleOf()) {
    const list = gifts.filter((x) => x.person === person);
    const head = el('div', 'ohead');
    const label = el('label', 'blabel', 'Budget');
    const input = /** @type {HTMLInputElement} */ (el('input', 'binput'));
    input.type = 'number';
    input.min = '0';
    input.max = '1000000';
    input.value = budgets[person] ? String(budgets[person]) : '';
    input.placeholder = 'none';
    input.setAttribute('aria-label', `Budget for ${person}`);
    input.addEventListener('change', () => {
      const v = money(Number(input.value));
      budgets = Object.fromEntries(Object.entries(budgets).filter(([k]) => k !== person));
      if (v > 0) budgets[person] = v;
      save();
      render();
    });
    label.append(input);
    head.append(
      el('span', 'oname', person),
      el('span', 'when', plural(list.length, 'gift')),
      label,
    );
    nodes.push(head, bar(list, budgets[person] ?? 0, person));
    const ul = el('ul');
    ul.append(...list.map((x) => giftRow(x, x.occasion || 'no occasion')));
    nodes.push(ul);
  }
  if (nodes.length === 0) nodes.push(el('p', 'note', 'No gifts yet. Add one with the form.'));
  return nodes;
}

function table(title, rows) {
  const t = el('table');
  const cap = el('caption', '', title);
  const head = el('tr');
  for (const h of ['', 'Gifts', 'Spent', 'Planned', 'Budget']) head.append(el('th', '', h));
  t.append(cap, head);
  for (const [name, list, budget] of rows) {
    const tr = el('tr');
    const planned = plannedOf(list);
    tr.append(
      el('th', '', name),
      el('td', '', String(list.length)),
      el('td', '', fmt.format(spentOf(list))),
      el('td', budget > 0 && planned > budget ? 'over' : '', fmt.format(planned)),
      el('td', '', budget > 0 ? fmt.format(budget) : '–'),
    );
    t.append(tr);
  }
  return t;
}

function renderTotals() {
  const tiles = el('div', 'tiles');
  const tile = (n, label) => {
    const d = el('div', 'tile');
    d.append(el('strong', '', n), el('span', '', label));
    return d;
  };
  tiles.append(
    tile(fmt.format(plannedOf(gifts)), 'planned'),
    tile(fmt.format(spentOf(gifts)), 'spent'),
    ...STATES.map((s) =>
      tile(String(gifts.filter((x) => x.state === s).length), LABEL[s].toLowerCase()),
    ),
  );
  const nodes = [tiles];
  const people = peopleOf();
  if (people.length > 0)
    nodes.push(
      table(
        'By person',
        people.map((p) => [p, gifts.filter((x) => x.person === p), budgets[p] ?? 0]),
      ),
    );
  if (occasions.length > 0)
    nodes.push(
      table(
        'By occasion',
        occasions.map((o) => [o.name, gifts.filter((x) => x.occasion === o.name), o.budget]),
      ),
    );
  return nodes;
}

function pickGift(id) {
  editing = id;
  fill(gifts.find((x) => x.id === id));
  render();
  $('idea').focus();
}
function fill(x) {
  $('idea').value = x?.idea ?? '';
  $('person').value = x?.person ?? '';
  $('occasion').value = x?.occasion ?? '';
  $('price').value = x && x.price > 0 ? String(x.price) : '';
  $('state').value = x?.state ?? 'idea';
}
function fillOccasion(o) {
  $('oname').value = o.name;
  $('odate').value = o.date;
  $('obudget').value = o.budget > 0 ? String(o.budget) : '';
  $('oyearly').checked = o.yearly;
  $('oname').focus();
}

function options(id, values) {
  $(id).replaceChildren(
    ...values.map((v) => {
      const o = document.createElement('option');
      o.value = v;
      return o;
    }),
  );
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const next = occasions.filter((o) => daysTo(o) >= 0).sort((a, b) => daysTo(a) - daysTo(b))[0];
  const open = gifts.filter((x) => x.state === 'idea').length;
  $('status').textContent = [
    next ? `${next.name} ${whenText(next)}` : '',
    open > 0 ? `${open} to buy` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  $('main').replaceChildren(
    ...(view === 'people'
      ? renderPeople()
      : view === 'totals'
        ? renderTotals()
        : renderOccasions()),
  );
  const x = gifts.find((y) => y.id === editing);
  if (!x) editing = 0;
  $('ftitle').textContent = x ? `Edit ${x.idea}` : 'Add a gift';
  $('submit').textContent = x ? 'Save' : 'Add';
  $('cancel').hidden = !x;
  $('del').hidden = !x;
  options('people', peopleOf());
  options(
    'occasions',
    occasions.map((o) => o.name),
  );
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'occasions';
    render();
  });

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const idea = str($('idea').value, 60);
  const person = str($('person').value, 30);
  if (idea === '' || person === '') return;
  const fields = {
    idea,
    person,
    occasion: str($('occasion').value, 30),
    price: money(Number($('price').value)),
    state: STATES.includes($('state').value) ? String($('state').value) : 'idea',
  };
  const x = gifts.find((y) => y.id === editing);
  if (x) Object.assign(x, fields);
  else if (gifts.length < MAX)
    gifts.push({ id: Math.max(0, ...gifts.map((y) => y.id)) + 1, ...fields });
  save();
  editing = 0;
  fill(undefined);
  render();
  $('idea').focus();
});
$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
});
$('del').addEventListener('click', () =>
  armed($('del'), 'Delete', () => {
    gifts = gifts.filter((y) => y.id !== editing);
    editing = 0;
    fill(undefined);
    save();
    render();
  }),
);
$('oform').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('oname').value, 30);
  const date = day(String($('odate').value));
  if (name === '' || date === '') return;
  const o = {
    name,
    date,
    yearly: Boolean($('oyearly').checked),
    budget: money(Number($('obudget').value)),
  };
  const at = occasions.findIndex((y) => y.name === name);
  if (at >= 0) occasions[at] = o;
  else if (occasions.length < 40) occasions.push(o);
  save();
  $('oname').value = '';
  $('odate').value = '';
  $('obudget').value = '';
  view = 'occasions';
  render();
});

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  fmt = formatter(props.currency);
  render();
});
render();
atMidnight();
