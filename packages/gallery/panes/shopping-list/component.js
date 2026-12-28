// A shopping list with quantities in dash.storage: add "2 milk", tick items in the shop
// (they sink to the bottom), change amounts with + and −, and clear what was bought.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_ITEMS = 150;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((i) => isObj(i) && typeof i.name === 'string' && i.name.trim() !== '')
    .map((i, n) => ({
      id: Number.isFinite(i.id) ? i.id : n + 1,
      name: i.name.trim().slice(0, 60),
      qty: Number.isInteger(i.qty) ? Math.min(Math.max(i.qty, 1), 99) : 1,
      done: i.done === true,
    }))
    .slice(0, MAX_ITEMS);
}

let items = [];
try {
  items = clean(await dash.storage.get('items'));
} catch (err) {
  dash.log('could not read the list:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('items', items).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// "2 milk", "milk x2" and "milk" all work.
function parse(text) {
  const t = text.trim().slice(0, 60);
  let m = /^(\d{1,2})\s*[x×]?\s+(.+)$/iu.exec(t);
  if (m) return { qty: Number(m[1]), name: m[2] };
  m = /^(.+?)\s+[x×]\s*(\d{1,2})$/iu.exec(t);
  if (m) return { qty: Number(m[2]), name: m[1] };
  return { qty: 1, name: t };
}

function iconButton(text, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function render(focus) {
  const sorted = [...items.filter((i) => !i.done), ...items.filter((i) => i.done)];
  /** @type {HTMLButtonElement | undefined} */
  let target;
  $('list').replaceChildren(
    ...sorted.map((item) => {
      const li = document.createElement('li');
      li.className = item.done ? 'done' : '';
      const tick = iconButton(item.done ? '✓' : '', `${item.name}, in the basket`, () => {
        item.done = !item.done;
        save();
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
      const count = document.createElement('span');
      count.textContent = String(item.qty);
      count.setAttribute('aria-label', `${item.qty} of ${item.name}`);
      const less = iconButton(
        item.qty > 1 ? '−' : '×',
        item.qty > 1 ? `One less ${item.name}` : `Remove ${item.name}`,
        () => {
          const removed = item.qty <= 1;
          if (removed) items = items.filter((i) => i !== item);
          else item.qty -= 1;
          save();
          render(removed ? 'text' : `less${item.id}`);
        },
      );
      const more = iconButton('+', `One more ${item.name}`, () => {
        item.qty = Math.min(item.qty + 1, 99);
        save();
        render(`more${item.id}`);
      });
      qty.append(less, count, more);
      li.append(tick, name, qty);
      if (focus === `tick${item.id}`) target = tick;
      if (focus === `less${item.id}`) target = less;
      if (focus === `more${item.id}`) target = more;
      return li;
    }),
  );
  const left = items.filter((i) => !i.done).length;
  const ticked = items.length - left;
  $('empty').hidden = items.length > 0;
  $('left').textContent = items.length > 0 ? `${left} to get` : '';
  $('clear').disabled = ticked === 0;
  $('clear').textContent = ticked > 0 ? `Clear ${ticked} ticked` : 'Clear ticked';
  if (focus === 'text') $('text').focus();
  else target?.focus();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const { qty, name } = parse($('text').value);
  if (name === '') return;
  const same = items.find((i) => !i.done && i.name.toLowerCase() === name.toLowerCase());
  if (same) same.qty = Math.min(same.qty + qty, 99);
  else if (items.length < MAX_ITEMS)
    items.push({
      id: Math.max(0, ...items.map((i) => i.id)) + 1,
      name,
      qty: Math.min(qty, 99) || 1,
      done: false,
    });
  $('text').value = '';
  save();
  render('text');
});

$('clear').addEventListener('click', () => {
  items = items.filter((i) => !i.done);
  save();
  render('text');
});

render();
