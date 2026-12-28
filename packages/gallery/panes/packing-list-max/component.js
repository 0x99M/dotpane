// Packing lists for several trips in dash.storage, built from the kind of trip, the nights and
// the weather (with amounts per night), split across bags with progress for each bag.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_TRIPS = 6;
const MAX_ITEMS = 150;
const WEATHER = ['hot', 'cold', 'rain', 'snow'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const low = (s) => s.trim().toLowerCase();

// Where an item goes: 0 the first bag (documents, chargers), 1 the second (clothes), 2 the third.
const KINDS = {
  'Weekend away': [
    ['Jeans', 1],
    ['Jumper', 1],
    ['Comfortable shoes', 1],
    ['Book', 0],
  ],
  'Beach holiday': [
    ['Swimsuit', 1, 2],
    ['Sunscreen', 2],
    ['After-sun', 1],
    ['Sunglasses', 2],
    ['Sun hat', 2],
    ['Beach towel', 1],
    ['Flip-flops', 1],
    ['Shorts', 1, 'half'],
  ],
  'City break': [
    ['Walking shoes', 1],
    ['Power bank', 2],
    ['Umbrella', 2],
    ['Travel card', 0],
    ['Camera', 2],
    ['Outfit for dinner', 1],
  ],
  'Business trip': [
    ['Laptop', 0],
    ['Laptop charger', 0],
    ['Suit', 1],
    ['Shirts', 1, 'night'],
    ['Smart shoes', 1],
    ['Notebook', 0],
    ['Travel adapter', 0],
  ],
  Hiking: [
    ['Hiking boots', 1],
    ['Rain jacket', 2],
    ['Warm layer', 2],
    ['Water bottle', 2],
    ['Map', 2],
    ['First aid kit', 2],
    ['Snacks', 2],
    ['Head torch', 2],
    ['Walking socks', 1, 'night'],
  ],
  'Ski trip': [
    ['Ski jacket', 1],
    ['Ski trousers', 1],
    ['Thermals', 1, 'half'],
    ['Ski gloves', 1],
    ['Goggles', 1],
    ['Beanie', 1],
    ['Ski socks', 1, 'night'],
    ['Lip balm', 2],
    ['Sunscreen', 2],
  ],
};
const WEATHER_ITEMS = {
  hot: [
    ['Sunscreen', 2],
    ['Sunglasses', 2],
    ['Sun hat', 2],
    ['Shorts', 1, 'half'],
    ['Water bottle', 2],
  ],
  cold: [
    ['Warm coat', 1],
    ['Scarf', 1],
    ['Gloves', 1],
    ['Jumper', 1, 2],
    ['Thermals', 1, 'half'],
  ],
  rain: [
    ['Rain jacket', 2],
    ['Umbrella', 2],
    ['Waterproof shoes', 1],
  ],
  snow: [
    ['Snow boots', 1],
    ['Gloves', 1],
    ['Beanie', 1],
    ['Thermals', 1, 'half'],
  ],
};

function qtyOf(rule, nights) {
  if (rule === 'night') return Math.min(nights + 1, 8);
  if (rule === 'half') return Math.min(Math.max(1, Math.ceil(nights / 2)), 5);
  return typeof rule === 'number' ? rule : 1;
}

function build(trip) {
  const n = trip.nights;
  const rows = [
    ['Phone charger', 0],
    ['Medication', 0],
    ['Wallet', 0],
    ['Keys', 0],
    ['Toothbrush', 1],
    ['Toothpaste', 1],
    ['Deodorant', 1],
    ['Underwear', 1, 'night'],
    ['Socks', 1, 'night'],
    ['T-shirts', 1, n <= 2 ? n + 1 : Math.min(Math.ceil(n * 0.8), 7)],
    ['Sleepwear', 1],
    ...(KINDS[trip.kind] ?? []),
    ...trip.weather.flatMap((w) => WEATHER_ITEMS[w] ?? []),
  ];
  if (trip.flying)
    rows.push(['Passport', 0], ['Boarding pass', 0], ['Liquids bag', 0], ['Headphones', 0]);
  if (n >= 5) rows.push(['Laundry bag', 1], ['Travel wash', 1]);
  const out = new Map();
  for (const [text, bag, rule] of rows) {
    const qty = qtyOf(rule, n);
    const k = low(String(text));
    const had = out.get(k);
    if (had) had.qty = Math.max(had.qty, qty);
    else out.set(k, { text: String(text), qty, bag: Number(bag) });
  }
  return [...out.values()];
}

function bagsFrom(props) {
  const raw = Array.isArray(props.bags) ? props.bags : [];
  const out = [...new Set(raw.map((b) => str(String(b), 20)).filter((b) => b !== ''))].slice(0, 6);
  return out.length > 0 ? out : ['Bag'];
}
function cleanTrips(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => isObj(t) && Number.isFinite(t.id))
    .map((t) => ({
      id: t.id,
      name: str(t.name, 30) || 'Trip',
      kind: Object.hasOwn(KINDS, String(t.kind)) ? String(t.kind) : 'Weekend away',
      nights: Number.isInteger(t.nights) ? Math.min(Math.max(t.nights, 1), 30) : 3,
      weather: Array.isArray(t.weather) ? t.weather.filter((w) => WEATHER.includes(w)) : [],
      flying: t.flying === true,
      notes: str(t.notes, 600),
    }))
    .slice(0, MAX_TRIPS);
}
function cleanItems(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((i) => isObj(i) && str(i.text, 50) !== '')
    .map((i, n) => ({
      id: Number.isFinite(i.id) ? i.id : n + 1,
      text: str(i.text, 50),
      qty: Number.isInteger(i.qty) ? Math.min(Math.max(i.qty, 1), 30) : 1,
      bag: str(i.bag, 20),
      done: i.done === true,
    }))
    .slice(0, MAX_ITEMS);
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}

let bags = bagsFrom(dash.props);
let trips = cleanTrips(await read('trips'));
const items = new Map();
for (const t of trips) items.set(t.id, cleanItems(await read(`trip:${t.id}`)));
let current = trips[0]?.id ?? 0; // 0 while a new trip is being set up
const timers = {};

function save(key, value) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    const done = value === undefined ? dash.storage.remove(key) : dash.storage.set(key, value);
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}
const mine = () => items.get(current) ?? [];
const saveItems = () => save(`trip:${current}`, mine());
const bagFor = (item) => (bags.includes(item.bag) ? item.bag : bags[0]);
const bagAt = (i) => bags[Math.min(i, bags.length - 1)];

/** @returns {any} */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function option(value, label) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}
function bagSelect(value, label) {
  const s = document.createElement('select');
  s.setAttribute('aria-label', label);
  s.append(...bags.map((b) => option(b, b)));
  s.value = value;
  return s;
}

function formTrip() {
  const weather = [...document.querySelectorAll('fieldset input')]
    .filter((i) => /** @type {HTMLInputElement} */ (i).checked)
    .map((i) => /** @type {HTMLInputElement} */ (i).value);
  const nights = Math.round(Number($('nights').value));
  return {
    name: str($('name').value, 30),
    kind: Object.hasOwn(KINDS, $('kind').value) ? $('kind').value : 'Weekend away',
    nights: nights >= 1 && nights <= 30 ? nights : 3,
    weather,
    flying: $('flying').checked,
    notes: str($('notes').value, 600),
  };
}

// Add the template's items that are missing and raise amounts that are now too low.
function merge(list, built) {
  const out = [...list];
  for (const b of built) {
    const had = out.find((i) => low(i.text) === low(b.text));
    if (had) had.qty = Math.max(had.qty, b.qty);
    else if (out.length < MAX_ITEMS)
      out.push({
        id: Math.max(0, ...out.map((i) => i.id)) + 1,
        text: b.text,
        qty: b.qty,
        bag: bagAt(b.bag),
        done: false,
      });
  }
  return out;
}

function renderTabs() {
  $('tabs').replaceChildren(
    ...trips.map((t) => {
      const b = el('button', '', t.name);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(t.id === current));
      b.addEventListener('click', () => {
        current = t.id;
        fillForm();
        render();
      });
      return b;
    }),
  );
  $('new').disabled = trips.length >= MAX_TRIPS;
}

function renderBags(focus) {
  const list = mine();
  /** @type {HTMLElement | undefined} */
  let target;
  const nodes = [];
  for (const bag of bags) {
    const here = list.filter((i) => bagFor(i) === bag);
    if (here.length === 0) continue;
    const packed = here.filter((i) => i.done).length;
    const box = el('section', 'bag');
    const h = el('h3', '', bag);
    h.append(el('span', '', `${packed} of ${here.length}`));
    const bar = el('div', 'bar');
    const fill = el('i');
    fill.style.width = `${Math.round((packed / here.length) * 100)}%`;
    bar.append(fill);
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${bag}: ${packed} of ${here.length} packed`);
    const ul = el('ul');
    for (const item of here) {
      const li = el('li', item.done ? 'done' : '');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = `i${item.id}`;
      cb.checked = item.done;
      cb.addEventListener('change', () => {
        item.done = cb.checked;
        saveItems();
        render(cb.id);
      });
      const label = document.createElement('label');
      label.htmlFor = cb.id;
      label.append(item.text);
      if (item.qty > 1) label.append(' ', el('b', '', `×${item.qty}`));
      const sel = bagSelect(bagFor(item), `Bag for ${item.text}`);
      sel.id = `b${item.id}`;
      sel.addEventListener('change', () => {
        item.bag = sel.value;
        saveItems();
        render(sel.id);
      });
      const del = el('button', 'del', '×');
      del.type = 'button';
      del.setAttribute('aria-label', `Remove ${item.text}`);
      del.addEventListener('click', () => {
        items.set(
          current,
          mine().filter((i) => i !== item),
        );
        saveItems();
        render('text');
      });
      li.append(cb, label, sel, del);
      ul.append(li);
    }
    box.append(h, bar, ul);
    nodes.push(box);
  }
  if (nodes.length === 0)
    nodes.push(
      el(
        'p',
        'empty',
        current ? 'This list is empty.' : 'Fill in the trip on the right and press Create list.',
      ),
    );
  $('bags').replaceChildren(...nodes);
  if (focus) target = $(focus) ?? undefined;
  target?.focus();
}

function fillForm() {
  const t = trips.find((x) => x.id === current);
  $('name').value = t?.name ?? '';
  $('kind').value = t?.kind ?? 'Weekend away';
  $('nights').value = String(t?.nights ?? 3);
  for (const i of document.querySelectorAll('fieldset input')) {
    const box = /** @type {HTMLInputElement} */ (i);
    box.checked = Boolean(t?.weather.includes(box.value));
  }
  $('flying').checked = t?.flying ?? false;
  $('notes').value = t?.notes ?? '';
}

function renderSide() {
  const t = trips.find((x) => x.id === current);
  const list = mine();
  const packed = list.filter((i) => i.done).length;
  const pct = list.length ? Math.round((packed / list.length) * 100) : 0;
  $('ttitle').textContent = t ? t.name : 'New trip';
  $('fill').style.width = `${pct}%`;
  $('bar').setAttribute('aria-valuenow', String(pct));
  $('bar').hidden = !t;
  $('sum').textContent = t
    ? `${packed} of ${list.length} packed · ${t.kind}, ${t.nights} night${t.nights === 1 ? '' : 's'}`
    : 'Set up the trip, then create its list.';
  $('build').textContent = t ? 'Update list' : 'Create list';
  $('drop').hidden = !t;
  $('add').hidden = !t;
}

function render(focus) {
  if (current && !trips.some((t) => t.id === current)) current = trips[0]?.id ?? 0;
  const chosen = $('addbag').value;
  $('addbag').replaceChildren(...bags.map((b) => option(b, b)));
  $('addbag').value = bags.includes(chosen) ? chosen : bags[0];
  renderTabs();
  renderBags(focus);
  renderSide();
  if (focus === 'text') $('text').focus();
}

$('kind').replaceChildren(...Object.keys(KINDS).map((k) => option(k, k)));

$('new').addEventListener('click', () => {
  current = 0;
  fillForm();
  render();
  $('name').focus();
});

$('trip').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = formTrip();
  const t = trips.find((x) => x.id === current);
  if (t) {
    Object.assign(t, { ...data, name: data.name || t.name });
    items.set(t.id, merge(mine(), build(t)));
  } else {
    if (trips.length >= MAX_TRIPS) return;
    const id = Math.max(0, ...trips.map((x) => x.id)) + 1;
    const trip = { id, ...data, name: data.name || `Trip ${id}` };
    trips.push(trip);
    current = id;
    items.set(id, merge([], build(trip)));
  }
  save('trips', trips);
  saveItems();
  fillForm();
  render();
});

// Notes are saved as you type, without rebuilding the list.
$('notes').addEventListener('input', () => {
  const t = trips.find((x) => x.id === current);
  if (!t) return;
  t.notes = str($('notes').value, 600);
  save('trips', trips);
});

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = str($('text').value, 50);
  const m = /^(\d{1,2})\s*[x×]?\s+(.+)$/iu.exec(raw);
  const text = m ? m[2] : raw;
  const qty = m ? Math.min(Math.max(Number(m[1]), 1), 30) : 1;
  const list = mine();
  if (text === '' || !current) return;
  const had = list.find((i) => low(i.text) === low(text));
  if (had) had.qty = Math.min(had.qty + qty, 30);
  else if (list.length < MAX_ITEMS)
    list.push({
      id: Math.max(0, ...list.map((i) => i.id)) + 1,
      text,
      qty,
      bag: $('addbag').value,
      done: false,
    });
  items.set(current, list);
  $('text').value = '';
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
      b.textContent = 'Delete trip';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete trip';
  const gone = current;
  trips = trips.filter((t) => t.id !== gone);
  items.delete(gone);
  save(`trip:${gone}`, undefined);
  save('trips', trips);
  current = trips[0]?.id ?? 0;
  fillForm();
  render();
});

dash.onProps((props) => {
  bags = bagsFrom(props);
  render();
});
fillForm();
render();
