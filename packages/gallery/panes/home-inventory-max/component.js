// A home register kept in dash.storage: things by room and category with value, purchase date,
// serial number and a small photo (each photo under its own key), room totals, a report and export.

// Files: a pane's frame can't download, so a file link shows its text to copy (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[download]') ?? null);
  if (link === null || !link.href.startsWith('data:')) return;
  event.preventDefault();
  const text = decodeURIComponent(link.href.slice(link.href.indexOf(',') + 1));
  const box = document.createElement('div');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', link.download || 'Export');
  box.style.cssText =
    'position:fixed;inset:8px;display:flex;flex-direction:column;gap:6px;padding:10px;z-index:9;' +
    'background:var(--dash-bg,#fff);color:var(--dash-text,#17191c);border:1px solid #c3c8d0;border-radius:8px';
  const head = document.createElement('p');
  head.style.cssText = 'margin:0;font-size:12px';
  head.textContent = `${link.download || 'Export'}: select all and copy, then paste into a file.`;
  const area = document.createElement('textarea');
  area.readOnly = true;
  area.value = text;
  area.style.cssText = 'flex:1;min-height:0;font:12px ui-monospace,monospace;resize:none';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.style.alignSelf = 'flex-end';
  close.addEventListener('click', () => box.remove());
  box.append(head, area, close);
  document.body.append(box);
  area.focus();
  area.select();
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/u;
const MAX = 200;
const PHOTOS = 16;
const SIDE = 200; // thumbnails are at most this many pixels on the long side
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const qtyOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 9999 ? v : 1);
const valueOf = (v) => (Number.isFinite(v) && v >= 0 && v <= 10000000 ? v : null);
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => isObj(t) && str(t.name, 50) !== '')
    .map((t, i) => ({
      id: Number.isInteger(t.id) ? t.id : i + 1,
      name: str(t.name, 50),
      room: str(t.room, 24) || 'Other',
      cat: str(t.cat, 24),
      qty: qtyOf(t.qty),
      value: valueOf(t.value),
      bought: typeof t.bought === 'string' && DATE.test(t.bought) ? t.bought : '',
      serial: str(t.serial, 60),
      note: str(t.note, 120),
      photo: t.photo === true,
    }))
    .slice(0, MAX);
}

let props = dash.props;
let items = [];
/** @type {Map<number, string>} */
const photos = new Map();
try {
  items = clean(await dash.storage.get('register'));
  await Promise.all(
    items
      .filter((t) => t.photo)
      .map(async (t) => {
        const url = await dash.storage.get(`photo:${t.id}`);
        if (typeof url === 'string' && PHOTO.test(url)) photos.set(t.id, url);
        else t.photo = false;
      }),
  );
} catch (err) {
  dash.log('could not read the register:', err.code ?? err);
}
let view = 'rooms';
let editing = 0;
/** @type {string | null | undefined} undefined: unchanged, null: remove, string: new photo */
let pending;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('register', items).catch((err) => {
      dash.log('not saved:', err.code ?? err);
      $('msg').textContent = 'Could not save. Pane storage may be full.';
    });
  }, 1000);
}

function money(v) {
  const currency = typeof props.currency === 'string' ? props.currency : 'EUR';
  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: v % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(v);
  } catch {
    return v.toFixed(2);
  }
}
const worth = (t) => (t.value ?? 0) * t.qty;
const sumOf = (list) => list.reduce((a, t) => a + worth(t), 0);
const groups = (key) =>
  [...new Set(items.map((t) => t[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));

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
function thumb(t) {
  const url = photos.get(t.id);
  if (!url) return el('span', 'thumb none', t.name.slice(0, 1).toUpperCase());
  const img = document.createElement('img');
  img.className = 'thumb';
  img.alt = '';
  img.src = url;
  return img;
}

// The Items toolbar stays in place while the list under it is redrawn, so typing keeps focus.
const tools = el('div', 'tools');
const search = document.createElement('input');
search.type = 'search';
search.placeholder = 'Search name, room, serial';
search.maxLength = 40;
search.setAttribute('aria-label', 'Search');
const sort = document.createElement('select');
sort.setAttribute('aria-label', 'Sort by');
for (const [v, t] of [
  ['name', 'Name'],
  ['value', 'Value'],
  ['bought', 'Newest'],
  ['room', 'Room'],
]) {
  const o = document.createElement('option');
  o.value = v;
  o.textContent = t;
  sort.append(o);
}
tools.append(search, sort);
const itemList = el('ul', 'items');
search.addEventListener('input', () => fillItems());
sort.addEventListener('change', () => fillItems());

function fillItems() {
  const q = search.value.trim().toLowerCase();
  const by = sort.value;
  const shown = items
    .filter(
      (t) => !q || `${t.name} ${t.room} ${t.cat} ${t.serial} ${t.note}`.toLowerCase().includes(q),
    )
    .sort((a, b) =>
      by === 'value'
        ? worth(b) - worth(a)
        : by === 'bought'
          ? b.bought.localeCompare(a.bought)
          : by === 'room'
            ? a.room.localeCompare(b.room) || a.name.localeCompare(b.name)
            : a.name.localeCompare(b.name),
    );
  itemList.replaceChildren(
    ...shown.map((t) => {
      const li = el('li');
      const pick = btn(t.name, 'pick', () => pickItem(t.id), `Edit ${t.name}`);
      pick.setAttribute('aria-current', String(t.id === editing));
      pick.dataset.dashPrivate = '';
      const sub = [
        t.room,
        t.cat,
        t.qty > 1 ? `×${t.qty}` : '',
        t.bought ? fmtDate.format(parseDay(t.bought)) : '',
        t.serial,
      ].filter(Boolean);
      li.append(
        thumb(t),
        pick,
        priv(el('span', 'val', t.value === null ? '—' : money(worth(t)))),
        priv(el('span', 'sub', sub.join(' · '))),
      );
      return li;
    }),
  );
  if (shown.length === 0)
    itemList.append(
      el('li', 'note', items.length === 0 ? 'Nothing recorded yet.' : 'Nothing matches.'),
    );
}

function renderRooms() {
  const grid = el('div', 'cards');
  for (const r of groups('room')) {
    const list = items.filter((t) => t.room === r).sort((a, b) => worth(b) - worth(a));
    const card = btn('', 'card', () => {
      search.value = r;
      sort.value = 'value';
      view = 'items';
      render();
    });
    card.setAttribute('aria-label', `${r}: ${list.length} things, show them`);
    const top = el('span', 'top');
    top.append(priv(el('strong', '', r)), priv(el('span', 'val', money(sumOf(list)))));
    const strip = el('span', 'strip');
    for (const t of list.slice(0, 5)) strip.append(thumb(t));
    card.append(
      top,
      el('span', 'sub', `${list.length} thing${list.length === 1 ? '' : 's'}`),
      priv(
        el(
          'span',
          'sub',
          list
            .slice(0, 3)
            .map((t) => t.name)
            .join(', '),
        ),
      ),
      strip,
    );
    grid.append(card);
  }
  if (items.length === 0)
    return [el('p', 'note', 'Nothing recorded yet. Add the first thing with the form.')];
  return [grid];
}

const csvCell = (v) => (/[",\n]/u.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
function csvText() {
  const rows = [
    [
      'name',
      'room',
      'category',
      'count',
      'value_each',
      'total',
      'currency',
      'bought',
      'model_serial',
      'note',
      'photo',
    ],
  ];
  for (const t of items)
    rows.push([
      t.name,
      t.room,
      t.cat,
      String(t.qty),
      t.value === null ? '' : t.value.toFixed(2),
      t.value === null ? '' : worth(t).toFixed(2),
      String(props.currency ?? ''),
      t.bought,
      t.serial,
      t.note,
      t.photo ? 'yes' : 'no',
    ]);
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

function renderReport() {
  const nodes = [];
  const total = sumOf(items);
  const stats = el('dl', 'stats');
  const stat = (k, v) => stats.append(el('dt', '', k), el('dd', '', v));
  stat('Total value', money(total));
  stats.lastElementChild.dataset.dashPrivate = '';
  stat('Things', String(items.reduce((a, t) => a + t.qty, 0)));
  stat('Photos', `${photos.size} of ${PHOTOS}`);
  nodes.push(stats);

  const cats = new Map();
  for (const t of items)
    cats.set(t.cat || 'No category', (cats.get(t.cat || 'No category') ?? 0) + worth(t));
  const ranked = [...cats.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  if (ranked.length > 0) {
    nodes.push(el('h3', '', 'Value by category'));
    const ul = el('ul', 'bars');
    for (const [c, v] of ranked) {
      const li = el('li');
      const bar = el('span', 'bar');
      const fill = el('span', 'fill');
      fill.style.width = `${Math.round((v / ranked[0][1]) * 100)}%`;
      bar.append(fill);
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', `${Math.round((v / total) * 100)}% of the total`);
      li.append(priv(el('span', 'name', c)), priv(el('span', 'val', money(v))), bar);
      ul.append(li);
    }
    nodes.push(ul);
  }

  const missing = items
    .map((t) => ({
      t,
      lack: [
        t.value === null ? 'value' : '',
        t.photo ? '' : 'photo',
        t.serial ? '' : 'serial',
      ].filter(Boolean),
    }))
    .filter((m) => m.lack.length > 0 && (m.t.value === null || (m.t.value ?? 0) >= 100))
    .sort((a, b) => worth(b.t) - worth(a.t));
  nodes.push(el('h3', '', `Missing details · ${missing.length}`));
  if (missing.length === 0)
    nodes.push(el('p', 'note', 'Every thing worth 100 or more has a value, photo and serial.'));
  const ul = el('ul', 'missing');
  for (const { t, lack } of missing.slice(0, 30)) {
    const li = el('li');
    li.append(
      priv(btn(t.name, 'pick', () => pickItem(t.id), `Edit ${t.name}`)),
      el('span', 'sub', `no ${lack.join(', no ')}`),
    );
    ul.append(li);
  }
  nodes.push(ul);

  const links = el('div', 'links');
  const csv = document.createElement('a');
  csv.textContent = 'CSV to copy';
  csv.download = 'home-register.csv';
  csv.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csvText())}`;
  const backup = document.createElement('a');
  backup.textContent = 'Backup with photos, to copy';
  backup.download = 'home-register.json';
  backup.href = `data:application/json;charset=utf-8,${encodeURIComponent(
    JSON.stringify({ items, photos: Object.fromEntries(photos) }),
  )}`;
  links.append(csv, backup);
  nodes.push(links);
  return nodes;
}

function renderForm() {
  const t = items.find((x) => x.id === editing);
  if (!t) editing = 0;
  $('ftitle').textContent = t ? `Edit ${t.name}` : 'Add a thing';
  $('submit').textContent = t ? 'Save' : 'Add';
  $('cancel').hidden = !t;
  $('del').hidden = !t;
  const url = pending === undefined ? (t ? photos.get(t.id) : undefined) : pending;
  $('preview').hidden = !url;
  if (url) $('preview').src = url;
  else $('preview').removeAttribute('src');
  $('nophoto').hidden = !url;
  const lists = { roomlist: groups('room'), catlist: groups('cat') };
  for (const [id, values] of Object.entries(lists))
    $(id).replaceChildren(
      ...values.map((v) => {
        const o = document.createElement('option');
        o.value = v;
        return o;
      }),
    );
}

function fill(t) {
  $('name').value = t?.name ?? '';
  $('room').value = t?.room ?? '';
  $('cat').value = t?.cat ?? '';
  $('value').value = t?.value === null || t === undefined ? '' : String(t.value);
  $('qty').value = String(t?.qty ?? 1);
  $('bought').value = t?.bought ?? '';
  $('serial').value = t?.serial ?? '';
  $('note').value = t?.note ?? '';
  $('file').value = '';
  $('msg').textContent = '';
  pending = undefined;
}

function pickItem(id) {
  editing = id;
  fill(items.find((t) => t.id === id));
  render();
  $('name').focus();
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  $('sum').textContent = `${items.length} things · ${money(sumOf(items))}`;
  if (view === 'items') {
    fillItems();
    $('main').replaceChildren(tools, itemList);
  } else $('main').replaceChildren(...(view === 'report' ? renderReport() : renderRooms()));
  renderForm();
}

// Draw the picked image on a small canvas and keep it as a JPEG data URL of a few kilobytes.
function shrink(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('image'));
      img.onload = () => {
        const scale = Math.min(1, SIDE / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('canvas'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let url = canvas.toDataURL('image/jpeg', 0.72);
        if (url.length > 24000) url = canvas.toDataURL('image/jpeg', 0.5);
        resolve(url);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

$('file').addEventListener('change', async () => {
  const file = $('file').files?.[0];
  if (!file) return;
  const t = items.find((x) => x.id === editing);
  if (!(t && photos.has(t.id)) && photos.size >= PHOTOS) {
    $('msg').textContent = `Room for ${PHOTOS} photos only. Remove one first.`;
    $('file').value = '';
    return;
  }
  try {
    const url = await shrink(file);
    if (!PHOTO.test(url)) throw new Error('format');
    pending = url;
    $('msg').textContent = 'Photo ready. Save to keep it.';
  } catch {
    $('msg').textContent = 'That file could not be read as an image.';
  }
  renderForm();
});
$('nophoto').addEventListener('click', () => {
  pending = null;
  $('file').value = '';
  renderForm();
});

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'rooms';
    render();
  });

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = str($('name').value, 50);
  const room = str($('room').value, 24);
  if (name === '' || room === '') return;
  const fields = {
    name,
    room,
    cat: str($('cat').value, 24),
    qty: qtyOf(Math.round(Number($('qty').value))),
    value: $('value').value === '' ? null : valueOf(Number($('value').value)),
    bought: DATE.test(String($('bought').value)) ? String($('bought').value) : '',
    serial: str($('serial').value, 60),
    note: str($('note').value, 120),
  };
  let t = items.find((x) => x.id === editing);
  if (t) Object.assign(t, fields);
  else {
    if (items.length >= MAX) {
      $('msg').textContent = `The register holds ${MAX} things.`;
      return;
    }
    t = { id: Math.max(0, ...items.map((x) => x.id)) + 1, ...fields, photo: false };
    items.push(t);
  }
  const id = t.id;
  try {
    if (typeof pending === 'string') {
      await dash.storage.set(`photo:${id}`, pending);
      photos.set(id, pending);
      t.photo = true;
    } else if (pending === null && t.photo) {
      await dash.storage.remove(`photo:${id}`);
      photos.delete(id);
      t.photo = false;
    }
  } catch (err) {
    dash.log('photo not saved:', err.code ?? err);
    save();
    render();
    $('msg').textContent = 'The photo could not be saved. Pane storage may be full.';
    return;
  }
  save();
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});

$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});
$('del').addEventListener('click', () => {
  const b = $('del');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete';
  const id = editing;
  items = items.filter((t) => t.id !== id);
  if (photos.delete(id))
    dash.storage
      .remove(`photo:${id}`)
      .catch((err) => dash.log('photo not removed:', err.code ?? err));
  editing = 0;
  fill(undefined);
  save();
  render();
});

dash.onProps((p) => {
  props = p;
  render();
});
fill(undefined);
render();
