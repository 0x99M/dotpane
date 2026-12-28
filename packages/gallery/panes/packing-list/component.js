// A packing list started from a template for the kind of trip, kept in dash.storage: tick
// items as they are packed, add or remove items, and untick everything for the next trip.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX = 120;
const BASICS = [
  'Phone charger',
  'Toothbrush',
  'Toothpaste',
  'Deodorant',
  'Medication',
  'Wallet',
  'Keys',
  'Underwear',
  'Socks',
  'Sleepwear',
];
const TEMPLATES = {
  'Weekend away': ['T-shirts', 'Jeans', 'Jumper', 'Comfortable shoes', 'Book'],
  'Beach holiday': [
    'Passport',
    'Swimsuit',
    'Sunscreen',
    'After-sun',
    'Sunglasses',
    'Sun hat',
    'Beach towel',
    'Flip-flops',
    'Shorts',
    'T-shirts',
  ],
  'City break': [
    'Walking shoes',
    'Day bag',
    'Power bank',
    'Umbrella',
    'Travel card',
    'Camera',
    'Outfit for dinner',
  ],
  'Business trip': [
    'Laptop',
    'Laptop charger',
    'Suit',
    'Shirts',
    'Smart shoes',
    'Notebook',
    'Headphones',
    'Travel adapter',
  ],
  Hiking: [
    'Hiking boots',
    'Rain jacket',
    'Warm layer',
    'Backpack',
    'Water bottle',
    'Map',
    'First aid kit',
    'Snacks',
    'Head torch',
  ],
  'Ski trip': [
    'Ski jacket',
    'Ski trousers',
    'Thermals',
    'Gloves',
    'Goggles',
    'Beanie',
    'Ski socks',
    'Lip balm',
    'Sunscreen',
  ],
};
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (Object.hasOwn(TEMPLATES, String(v)) ? String(v) : 'Weekend away');

function fromTemplate(kind) {
  return {
    kind,
    items: [...new Set([...BASICS, ...TEMPLATES[kind]])].map((text, i) => ({
      id: i + 1,
      text,
      done: false,
    })),
  };
}
function clean(value) {
  if (!isObj(value) || !Array.isArray(value.items)) return null;
  return {
    kind: kindOf(value.kind),
    items: value.items
      .filter((i) => isObj(i) && typeof i.text === 'string' && i.text.trim() !== '')
      .map((i, n) => ({
        id: Number.isFinite(i.id) ? i.id : n + 1,
        text: i.text.trim().slice(0, 50),
        done: i.done === true,
      }))
      .slice(0, MAX),
  };
}

let wanted = kindOf(dash.props.template);
let trip = null;
try {
  trip = clean(await dash.storage.get('trip'));
} catch (err) {
  dash.log('could not read the list:', err.code ?? err);
}
if (!trip) trip = fromTemplate(wanted);
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('trip', trip).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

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

function render(focus) {
  const packed = trip.items.filter((i) => i.done).length;
  const total = trip.items.length;
  const pct = total > 0 ? Math.round((packed / total) * 100) : 0;
  $('title').textContent = trip.kind;
  $('count').textContent = total > 0 ? `${packed} of ${total} packed` : '';
  $('fill').style.width = `${pct}%`;
  $('bar').setAttribute('aria-valuenow', String(pct));
  $('change').hidden = wanted === trip.kind;
  $('changetext').textContent = `Settings say ${wanted}.`;
  $('list').replaceChildren(
    ...trip.items.map((item) => {
      const li = document.createElement('li');
      li.className = item.done ? 'done' : '';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `i${item.id}`;
      box.checked = item.done;
      box.addEventListener('change', () => {
        item.done = box.checked;
        save();
        render(box.id);
      });
      const label = document.createElement('label');
      label.htmlFor = box.id;
      label.textContent = item.text;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${item.text}`);
      del.addEventListener('click', () => {
        trip.items = trip.items.filter((i) => i !== item);
        save();
        render('text');
      });
      li.append(box, label, del);
      return li;
    }),
  );
  if (focus) $(focus)?.focus();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = String($('text').value).trim().slice(0, 50);
  if (text === '' || trip.items.length >= MAX) return;
  if (!trip.items.some((i) => i.text.toLowerCase() === text.toLowerCase()))
    trip.items.push({ id: Math.max(0, ...trip.items.map((i) => i.id)) + 1, text, done: false });
  $('text').value = '';
  save();
  render('text');
});

$('reset').addEventListener('click', () =>
  twoStep($('reset'), 'Untick everything?', () => {
    for (const i of trip.items) i.done = false;
    $('reset').textContent = 'Start over';
    save();
    render();
  }),
);

$('switch').addEventListener('click', () =>
  twoStep($('switch'), 'Replace list?', () => {
    trip = fromTemplate(wanted);
    $('switch').textContent = 'Use it';
    save();
    render();
  }),
);

dash.onProps((props) => {
  wanted = kindOf(props.template);
  render();
});
render();
