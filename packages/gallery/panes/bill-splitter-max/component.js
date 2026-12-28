// An itemised bill: each item is shared by the people who had it (or everyone), tax and tip are
// shared in proportion to what each person had, and shares can be rounded up. All sums are in
// whole cents, so the shares add up exactly. The bill is kept in dash.storage.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
let digits = 2;

const SAMPLE = {
  people: [
    { id: 1, name: 'Ana' },
    { id: 2, name: 'Ben' },
    { id: 3, name: 'Chloe' },
  ],
  items: [
    { id: 4, name: 'Pizza', price: '24.00', who: [] },
    { id: 5, name: 'Salad', price: '11.50', who: [2] },
    { id: 6, name: 'Wine', price: '32.00', who: [1, 3] },
  ],
  tax: 8,
  tip: 15,
  round: '0',
};

const str = (v, max) => String(v ?? '').slice(0, max);
function clean(b) {
  if (!Array.isArray(b?.people) || !Array.isArray(b.items))
    return JSON.parse(JSON.stringify(SAMPLE));
  const people = b.people
    .filter((p) => Number.isInteger(p?.id))
    .slice(0, 20)
    .map((p) => ({ id: p.id, name: str(p.name, 24) }));
  const ids = people.map((p) => p.id);
  const items = b.items
    .filter((i) => Number.isInteger(i?.id))
    .slice(0, 60)
    .map((i) => ({
      id: i.id,
      name: str(i.name, 40),
      price: str(i.price, 12),
      who: (Array.isArray(i.who) ? i.who : []).filter((id) => ids.includes(id)),
    }));
  const pct = (v, d) => (Number.isFinite(Number(v)) ? Math.min(Math.max(Number(v), 0), 50) : d);
  return {
    people,
    items,
    tax: pct(b.tax, 0),
    tip: pct(b.tip, 15),
    round: ['0', '0.5', '1', '5'].includes(b.round) ? b.round : '0',
  };
}

let bill = clean(await dash.storage.get('bill').catch(() => undefined));
let nextId = Math.max(0, ...bill.people.map((p) => p.id), ...bill.items.map((i) => i.id)) + 1;

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('bill', bill).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

const fmt = (minor) => money.format(minor / 10 ** digits);
const minor = (text) => {
  const n = Number(String(text).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 10 ** digits) : 0;
};
const nameOf = (p, i) => p.name.trim() || `Person ${i + 1}`;

// Shares `total` in proportion to `weights` (equal if they are all 0), largest remainders first,
// so the parts are whole numbers that add up to exactly `total`.
function split(total, weights, offset = 0) {
  const n = weights.length;
  if (n === 0) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  const w = sum > 0 ? weights : weights.map(() => 1);
  const wsum = sum > 0 ? sum : n;
  const exact = w.map((x) => (total * x) / wsum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => [x - Math.floor(x), (i + offset) % n, i])
    .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, , i] of order) {
    if (left <= 0) break;
    parts[i] += 1;
    left -= 1;
  }
  return parts;
}

function compute() {
  const ids = bill.people.map((p) => p.id);
  const sub = ids.map(() => 0);
  const had = ids.map(() => []);
  bill.items.forEach((item, k) => {
    const who = item.who.length > 0 ? item.who : ids;
    const shares = split(
      minor(item.price),
      who.map(() => 1),
      k,
    );
    who.forEach((id, j) => {
      const i = ids.indexOf(id);
      sub[i] += shares[j];
      if (item.name.trim())
        had[i].push(who.length > 1 ? `${item.name.trim()} (1/${who.length})` : item.name.trim());
    });
  });
  const subtotal = sub.reduce((a, b) => a + b, 0);
  const taxTotal = Math.round((subtotal * bill.tax) / 100);
  const tipTotal = Math.round((subtotal * bill.tip) / 100);
  const tax = split(taxTotal, sub);
  const tip = split(tipTotal, sub);
  const step = Math.max(1, Math.round(Number(bill.round) * 10 ** digits));
  const rows = bill.people.map((p, i) => {
    const exact = sub[i] + tax[i] + tip[i];
    const pays = bill.round === '0' ? exact : Math.ceil(exact / step) * step;
    return { name: nameOf(p, i), sub: sub[i], tax: tax[i], tip: tip[i], exact, pays, had: had[i] };
  });
  const paid = rows.reduce((a, r) => a + r.pays, 0);
  const total = subtotal + taxTotal + tipTotal;
  return { rows, subtotal, taxTotal, tipTotal, total, extra: paid - total };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function input(type, value, label, onChange) {
  const node = el('input');
  node.type = type;
  node.value = value;
  node.setAttribute('aria-label', label);
  node.addEventListener('input', () => onChange(node.value));
  return node;
}

function drawItems() {
  $('items').replaceChildren(
    ...bill.items.map((item, k) => {
      const li = el('li');
      const name = input('text', item.name, `Item ${k + 1}`, (v) => {
        item.name = str(v, 40);
        changed(false);
      });
      name.placeholder = 'Item';
      name.maxLength = 40;
      const price = input('text', item.price, `Price of item ${k + 1}`, (v) => {
        item.price = str(v, 12);
        changed(false);
      });
      price.inputMode = 'decimal';
      price.placeholder = '0.00';
      price.className = 'price';
      const x = el('button', 'x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${item.name || `item ${k + 1}`}`);
      x.addEventListener('click', () => {
        bill.items = bill.items.filter((i) => i !== item);
        changed(true);
      });
      const who = el('div', 'who');
      who.setAttribute('role', 'group');
      who.setAttribute('aria-label', 'Who had it');
      bill.people.forEach((p, i) => {
        const chip = el('button', 'chip', nameOf(p, i));
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(item.who.includes(p.id)));
        chip.addEventListener('click', () => {
          item.who = item.who.includes(p.id)
            ? item.who.filter((id) => id !== p.id)
            : [...item.who, p.id];
          changed(true);
        });
        who.append(chip);
      });
      if (item.who.length === 0) who.append(el('span', 'everyone', 'everyone'));
      li.append(name, price, x, who);
      return li;
    }),
  );
}

function drawPeople() {
  $('people').replaceChildren(
    ...bill.people.map((p, i) => {
      const li = el('li');
      const name = input('text', p.name, `Person ${i + 1}`, (v) => {
        p.name = str(v, 24);
        save();
        drawItemsSoon();
        drawSummary();
      });
      name.maxLength = 24;
      name.placeholder = `Person ${i + 1}`;
      const x = el('button', 'x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${nameOf(p, i)}`);
      x.disabled = bill.people.length <= 1;
      x.addEventListener('click', () => {
        bill.people = bill.people.filter((q) => q !== p);
        for (const item of bill.items) item.who = item.who.filter((id) => id !== p.id);
        changed(true);
      });
      li.append(name, x);
      return li;
    }),
  );
}

let itemsTimer;
function drawItemsSoon() {
  clearTimeout(itemsTimer);
  itemsTimer = setTimeout(drawItems, 400); // redraw chips after typing a name, not on each key
}

function drawSummary() {
  const s = compute();
  $('summary').replaceChildren(
    ...s.rows.map((r) => {
      const li = el('li');
      const head = el('div', 'head');
      head.append(el('b', 'name', r.name), el('b', 'pays', fmt(r.pays)));
      const parts = [`items ${fmt(r.sub)}`, `tax ${fmt(r.tax)}`, `tip ${fmt(r.tip)}`];
      if (r.pays !== r.exact) parts.push(`exact ${fmt(r.exact)}`);
      li.append(head, el('span', 'parts', parts.join(' · ')));
      return li;
    }),
  );
  const extra = s.extra > 0 ? ` · rounding adds ${fmt(s.extra)} to the tip` : '';
  $('totals').textContent =
    `Items ${fmt(s.subtotal)} + tax ${fmt(s.taxTotal)} + tip ${fmt(s.tipTotal)} = ${fmt(s.total)}${extra}`;
}

function summaryText() {
  const s = compute();
  const lines = s.rows.map(
    (r) => `${r.name}: ${fmt(r.pays)}${r.had.length ? ` (${r.had.join(', ')})` : ''}`,
  );
  return [
    `Bill split between ${s.rows.length}`,
    ...lines,
    `Total ${fmt(s.total)}: items ${fmt(s.subtotal)}, tax ${fmt(s.taxTotal)} (${bill.tax}%), tip ${fmt(s.tipTotal)} (${bill.tip}%)${s.extra > 0 ? `, plus ${fmt(s.extra)} from rounding` : ''}`,
  ].join('\n');
}

function changed(redraw) {
  save();
  if (redraw) {
    drawItems();
    drawPeople();
  }
  drawSummary();
}

function drawAll() {
  $('tax').value = String(bill.tax);
  $('tip').value = String(bill.tip);
  $('round').value = bill.round;
  drawItems();
  drawPeople();
  drawSummary();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = el('textarea', 'offscreen');
    area.value = text;
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

$('add-item').addEventListener('click', () => {
  if (bill.items.length >= 60) return;
  bill.items.push({ id: nextId++, name: '', price: '', who: [] });
  changed(true);
  $('items').lastElementChild?.querySelector('input')?.focus();
});
$('new-bill').addEventListener('click', () => {
  bill.items = [{ id: nextId++, name: '', price: '', who: [] }];
  changed(true);
});
$('add-person').addEventListener('submit', (e) => {
  e.preventDefault();
  if (bill.people.length >= 20) return;
  bill.people.push({ id: nextId++, name: str($('person-name').value.trim(), 24) });
  $('person-name').value = '';
  changed(true);
});
for (const id of ['tax', 'tip'])
  $(id).addEventListener('input', () => {
    const v = Number($(id).value);
    bill[id] = Number.isFinite(v) ? Math.min(Math.max(v, 0), 50) : 0;
    changed(false);
  });
$('round').addEventListener('change', () => {
  bill.round = $('round').value;
  changed(false);
});
$('copy').addEventListener('click', async () => {
  $('copy').textContent = (await copyText(summaryText())) ? 'Copied' : 'Copy blocked';
  setTimeout(() => ($('copy').textContent = 'Copy summary'), 1500);
});

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  digits = money.resolvedOptions().maximumFractionDigits;
  drawAll();
}
dash.onProps(applyProps);
applyProps(dash.props);
