// Several shopping lists in dash.storage, grouped by aisle in the order you walk the shop.
// New items are guessed into an aisle; ticked items are counted to offer your usual buys.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_LISTS = 6;
const MAX_ITEMS = 150;
const MAX_FREQ = 150;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const low = (s) => s.trim().toLowerCase();

// Common words and the kind of aisle they live in; matched to the aisle names in settings.
const GUESS = {
  produce:
    'apple apples banana bananas lettuce tomato tomatoes onion onions potato potatoes carrot carrots lemon lemons lime limes garlic pepper peppers cucumber spinach avocado berries grapes orange oranges pear pears mushrooms herbs basil ginger salad fruit broccoli courgette zucchini celery',
  bakery: 'bread bagels rolls baguette croissants buns tortillas wraps cake muffins',
  dairy: 'milk cheese yogurt yoghurt butter cream eggs egg',
  meat: 'chicken beef pork mince bacon ham sausages fish salmon tuna prawns shrimp turkey lamb',
  pantry:
    'rice pasta flour sugar salt oil vinegar beans lentils cereal oats sauce spices honey jam coffee tea nuts crisps soup stock',
  frozen: 'frozen peas pizza ice',
  drinks: 'water juice soda beer wine cola lemonade',
  household:
    'soap detergent toilet tissues sponges foil shampoo toothpaste batteries bulbs bags cleaner',
};

function aislesFrom(props) {
  const raw = Array.isArray(props.aisles) ? props.aisles : [];
  const out = [...new Set(raw.map((a) => str(String(a), 24)).filter((a) => a !== ''))].slice(0, 20);
  return out.length > 0 ? out : ['Other'];
}
function cleanLists(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((l) => isObj(l) && Number.isFinite(l.id) && str(l.name, 30) !== '')
    .map((l) => ({ id: l.id, name: str(l.name, 30) }))
    .slice(0, MAX_LISTS);
}
function cleanItems(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((i) => isObj(i) && str(i.name, 60) !== '')
    .map((i, n) => ({
      id: Number.isFinite(i.id) ? i.id : n + 1,
      name: str(i.name, 60),
      qty: Number.isInteger(i.qty) ? Math.min(Math.max(i.qty, 1), 99) : 1,
      aisle: str(i.aisle, 24),
      done: i.done === true,
    }))
    .slice(0, MAX_ITEMS);
}
function cleanFreq(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [k, f] of Object.entries(value))
    if (isObj(f) && str(f.name, 60) !== '' && Number.isFinite(f.n))
      out[k.slice(0, 60)] = { name: str(f.name, 60), aisle: str(f.aisle, 24), n: f.n };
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

let aisles = aislesFrom(dash.props);
let lists = cleanLists(await read('lists'));
let listsStored = lists.length > 0;
if (lists.length === 0) {
  const names = Array.isArray(dash.props.lists) ? dash.props.lists : [];
  lists = [...new Set(names.map((n) => str(String(n), 30)).filter((n) => n !== ''))]
    .slice(0, MAX_LISTS)
    .map((name, i) => ({ id: i + 1, name }));
  if (lists.length === 0) lists = [{ id: 1, name: 'Shopping' }];
}
const items = new Map();
for (const l of lists) items.set(l.id, cleanItems(await read(`list:${l.id}`)));
let freq = cleanFreq(await read('freq'));
let current = lists[0].id;
let renaming = false;
const timers = {};

function save(key, value) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    const done = value === undefined ? dash.storage.remove(key) : dash.storage.set(key, value);
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}
function saveLists() {
  listsStored = true;
  save('lists', lists);
}
const mine = () => items.get(current) ?? [];
function saveItems() {
  if (!listsStored) saveLists();
  save(`list:${current}`, mine());
}

// The aisle from settings that matches a kind such as "dairy", or the last aisle.
const fallback = () => aisles.find((a) => low(a) === 'other') ?? aisles[aisles.length - 1];
function aisleOf(kind) {
  return aisles.find((a) => low(a).startsWith(kind)) ?? aisles.find((a) => low(a).includes(kind));
}
function guess(name) {
  const known = freq[low(name)]?.aisle;
  if (known && aisles.includes(known)) return known;
  const words = low(name).split(/[^a-z]+/u);
  for (const [kind, list] of Object.entries(GUESS)) {
    const set = new Set(list.split(' '));
    if (words.some((w) => set.has(w))) {
      const a = aisleOf(kind);
      if (a) return a;
    }
  }
  return fallback();
}
const aisleFor = (item) => (aisles.includes(item.aisle) ? item.aisle : fallback());

function parse(text) {
  const t = text.trim().slice(0, 60);
  let m = /^(\d{1,2})\s*[x×]?\s+(.+)$/iu.exec(t);
  if (m) return { qty: Number(m[1]), name: m[2] };
  m = /^(.+?)\s+[x×]\s*(\d{1,2})$/iu.exec(t);
  if (m) return { qty: Number(m[2]), name: m[1] };
  return { qty: 1, name: t };
}

function addItem(name, qty, aisle) {
  const list = mine();
  const same = list.find((i) => !i.done && low(i.name) === low(name));
  if (same) same.qty = Math.min(same.qty + qty, 99);
  else if (list.length >= MAX_ITEMS) return;
  else
    list.push({
      id: Math.max(0, ...list.map((i) => i.id)) + 1,
      name,
      qty: Math.min(Math.max(qty, 1), 99),
      aisle: aisle || guess(name),
      done: false,
    });
  items.set(current, list);
  saveItems();
}

function count(item) {
  const k = low(item.name);
  freq[k] = { name: item.name, aisle: item.aisle, n: (freq[k]?.n ?? 0) + 1 };
  const keep = Object.entries(freq)
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, MAX_FREQ);
  freq = Object.fromEntries(keep);
  save('freq', freq);
}

function button(text, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}
function option(value, label) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

function renderTabs() {
  $('tabs').replaceChildren(
    ...lists.map((l) => {
      const open = (items.get(l.id) ?? []).filter((i) => !i.done).length;
      const b = button(open > 0 ? `${l.name} · ${open}` : l.name, '', () => {
        current = l.id;
        renaming = false;
        render();
      });
      b.setAttribute('aria-pressed', String(l.id === current));
      return b;
    }),
  );
}

function renderItems(focus) {
  const list = mine();
  /** @type {HTMLElement | undefined} */
  let target;
  const nodes = [];
  for (const aisle of aisles) {
    const here = list.filter((i) => aisleFor(i) === aisle);
    if (here.length === 0) continue;
    here.sort((a, b) => Number(a.done) - Number(b.done));
    const h = document.createElement('h3');
    const left = here.filter((i) => !i.done).length;
    h.textContent = `${aisle} `;
    const span = document.createElement('span');
    span.textContent = left > 0 ? `· ${left}` : '· done';
    h.append(span);
    const ul = document.createElement('ul');
    for (const item of here) {
      const li = document.createElement('li');
      li.className = item.done ? 'done' : '';
      const tick = button(item.done ? '✓' : '', `${item.name}, in the basket`, () => {
        item.done = !item.done;
        if (item.done) count(item);
        saveItems();
        render(`tick${item.id}`);
      });
      tick.className = 'tick';
      tick.setAttribute('aria-pressed', String(item.done));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item.name;
      name.title = item.name;
      const qty = document.createElement('span');
      qty.className = 'qty';
      const n = document.createElement('span');
      n.textContent = String(item.qty);
      const removes = item.qty <= 1;
      const less = button(
        removes ? '×' : '−',
        removes ? `Remove ${item.name}` : `One less ${item.name}`,
        () => {
          if (removes)
            items.set(
              current,
              mine().filter((i) => i !== item),
            );
          else item.qty -= 1;
          saveItems();
          render(removes ? 'text' : `less${item.id}`);
        },
      );
      const more = button('+', `One more ${item.name}`, () => {
        item.qty = Math.min(item.qty + 1, 99);
        saveItems();
        render(`more${item.id}`);
      });
      qty.append(less, n, more);
      const select = document.createElement('select');
      select.setAttribute('aria-label', `Aisle for ${item.name}`);
      select.append(...aisles.map((a) => option(a, a)));
      select.value = aisleFor(item);
      select.addEventListener('change', () => {
        item.aisle = select.value;
        const k = low(item.name);
        if (freq[k]) freq[k].aisle = item.aisle;
        saveItems();
        render(`aisle${item.id}`);
      });
      li.append(tick, name, qty, select);
      ul.append(li);
      if (focus === `tick${item.id}`) target = tick;
      if (focus === `less${item.id}`) target = less;
      if (focus === `more${item.id}`) target = more;
      if (focus === `aisle${item.id}`) target = select;
    }
    nodes.push(h, ul);
  }
  if (nodes.length === 0) {
    const p = document.createElement('p');
    p.id = 'empty';
    p.textContent = 'This list is empty.';
    nodes.push(p);
  }
  $('items').replaceChildren(...nodes);
  return target;
}

function renderSide() {
  const onList = new Set(
    mine()
      .filter((i) => !i.done)
      .map((i) => low(i.name)),
  );
  const top = Object.entries(freq)
    .filter(([k]) => !onList.has(k))
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 10);
  $('chips').replaceChildren(
    ...top.map(([, f]) => {
      const b = button(`+ ${f.name} `, `Add ${f.name}, bought ${f.n} times`, () => {
        addItem(f.name, 1, aisles.includes(f.aisle) ? f.aisle : '');
        render('text');
      });
      const small = document.createElement('small');
      small.textContent = `×${f.n}`;
      b.append(small);
      return b;
    }),
  );
  $('nochips').hidden = top.length > 0;
  const list = mine();
  const left = list.filter((i) => !i.done).length;
  const ticked = list.length - left;
  $('left').textContent = list.length > 0 ? `${left} of ${list.length} to get` : '';
  $('clear').disabled = ticked === 0;
  $('clear').textContent = ticked > 0 ? `Clear ${ticked} ticked` : 'Clear ticked';
  $('drop').hidden = lists.length < 2;
}

function render(focus) {
  if (!lists.some((l) => l.id === current)) current = lists[0].id;
  const choice = $('aisle').value;
  $('aisle').replaceChildren(option('', 'Aisle: auto'), ...aisles.map((a) => option(a, a)));
  $('aisle').value = aisles.includes(choice) ? choice : '';
  $('lname').placeholder = renaming ? 'New name' : 'New list';
  renderTabs();
  const target = renderItems(focus);
  renderSide();
  if (focus === 'text') $('text').focus();
  else target?.focus();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const { qty, name } = parse($('text').value);
  if (name === '') return;
  addItem(name, qty, $('aisle').value);
  $('text').value = '';
  $('aisle').value = '';
  render('text');
});

$('newlist').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('lname').value, 30);
  if (name === '') return;
  if (renaming) {
    const l = lists.find((x) => x.id === current);
    if (l) l.name = name;
    renaming = false;
  } else if (lists.length < MAX_LISTS) {
    current = Math.max(0, ...lists.map((l) => l.id)) + 1;
    lists.push({ id: current, name });
    items.set(current, []);
  } else {
    $('lname').value = '';
    $('lname').placeholder = `Up to ${MAX_LISTS} lists`;
    return;
  }
  $('lname').value = '';
  saveLists();
  render('text');
});

$('rename').addEventListener('click', () => {
  renaming = true;
  $('lname').value = lists.find((l) => l.id === current)?.name ?? '';
  render();
  $('lname').focus();
});

$('clear').addEventListener('click', () => {
  items.set(
    current,
    mine().filter((i) => !i.done),
  );
  saveItems();
  render('text');
});

$('drop').addEventListener('click', () => {
  const b = $('drop');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure? Delete';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete list';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete list';
  const gone = current;
  lists = lists.filter((l) => l.id !== gone);
  items.delete(gone);
  save(`list:${gone}`, undefined);
  saveLists();
  render();
});

dash.onProps((props) => {
  aisles = aislesFrom(props);
  render();
});
render();
