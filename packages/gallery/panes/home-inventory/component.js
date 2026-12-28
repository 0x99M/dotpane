// A home inventory kept in dash.storage: things, the room each one is in, how many, and a note,
// with room buttons and a search to find something again.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX = 300;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const qtyOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 9999 ? v : 1);

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => isObj(t) && str(t.name, 50) !== '')
    .map((t, i) => ({
      id: Number.isInteger(t.id) ? t.id : i + 1,
      name: str(t.name, 50),
      room: str(t.room, 24) || 'Other',
      qty: qtyOf(t.qty),
      note: str(t.note, 60),
    }))
    .slice(0, MAX);
}

let items = [];
try {
  items = clean(await dash.storage.get('items'));
} catch (err) {
  dash.log('could not read the inventory:', err.code ?? err);
}
let room = '';
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('items', items).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const rooms = () => [...new Set(items.map((t) => t.room))].sort((a, b) => a.localeCompare(b));

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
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

function bump(t, by) {
  t.qty = Math.max(1, Math.min(9999, t.qty + by));
  save();
  render();
  $(`${by > 0 ? 'p' : 'm'}${t.id}`)?.focus();
}

function row(t, showRoom) {
  const li = el('li');
  const x = btn(
    '×',
    'del',
    () => {
      if (x.dataset.armed !== '1') {
        x.dataset.armed = '1';
        x.textContent = 'Sure?';
        setTimeout(() => {
          x.dataset.armed = '';
          x.textContent = '×';
        }, 3000);
        return;
      }
      items = items.filter((y) => y.id !== t.id);
      save();
      render();
    },
    `Delete ${t.name}`,
  );
  const minus = btn('−', 'step', () => bump(t, -1), `One less ${t.name}`);
  minus.id = `m${t.id}`;
  minus.disabled = t.qty <= 1;
  const plus = btn('+', 'step', () => bump(t, 1), `One more ${t.name}`);
  plus.id = `p${t.id}`;
  const qty = el('span', 'qty', `×${t.qty}`);
  const sub = [showRoom ? t.room : '', t.note].filter(Boolean).join(' · ');
  li.append(priv(el('span', 'name', t.name)), minus, qty, plus, x);
  if (sub) li.append(priv(el('span', 'sub', sub)));
  return li;
}

function render() {
  const all = rooms();
  if (room && !all.includes(room)) room = '';
  $('rooms').replaceChildren(
    ...['', ...all].map((r) => {
      const n = r ? items.filter((t) => t.room === r).length : items.length;
      const b = btn(`${r || 'All'} ${n}`, 'room', () => {
        room = r;
        render();
      });
      b.setAttribute('aria-pressed', String(r === room));
      return b;
    }),
  );
  $('roomlist').replaceChildren(
    ...all.map((r) => {
      const o = document.createElement('option');
      o.value = r;
      return o;
    }),
  );

  const q = str($('q').value, 40).toLowerCase();
  const shown = items
    .filter((t) => !room || t.room === room)
    .filter((t) => !q || `${t.name} ${t.room} ${t.note}`.toLowerCase().includes(q))
    .sort((a, b) => a.room.localeCompare(b.room) || a.name.localeCompare(b.name));
  $('count').textContent = `${shown.length} of ${items.length}`;

  const nodes = [];
  if (room || q) {
    const ul = el('ul');
    ul.append(...shown.map((t) => row(t, !room)));
    nodes.push(ul);
  } else {
    for (const r of all) {
      nodes.push(el('h3', '', r));
      const ul = el('ul');
      ul.append(...shown.filter((t) => t.room === r).map((t) => row(t, false)));
      nodes.push(ul);
    }
  }
  $('list').replaceChildren(...nodes);
  $('empty').hidden = shown.length > 0;
  $('empty').textContent =
    items.length === 0 ? 'Nothing here yet. Add the first thing.' : 'Nothing matches.';
}

function openForm(open) {
  $('form').hidden = !open;
  $('open').hidden = open;
  if (open) {
    $('name').value = '';
    $('room').value = room;
    $('qty').value = '1';
    $('note').value = '';
    $('name').focus();
  } else $('open').focus();
}

$('q').addEventListener('input', () => render());
$('open').addEventListener('click', () => openForm(true));
$('cancel').addEventListener('click', () => openForm(false));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 50);
  const r = str($('room').value, 24);
  if (name === '' || r === '' || items.length >= MAX) return;
  const id = Math.max(0, ...items.map((t) => t.id)) + 1;
  items.push({
    id,
    name,
    room: r,
    qty: qtyOf(Math.round(Number($('qty').value))),
    note: str($('note').value, 60),
  });
  save();
  render();
  // Keep the form open with the same room, for adding several things in a row.
  $('name').value = '';
  $('qty').value = '1';
  $('note').value = '';
  $('name').focus();
});

render();
