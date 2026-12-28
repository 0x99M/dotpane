// Shared group expenses kept in pane storage: groups with members, expenses split equally between
// the people ticked, balances on a chart, the fewest payments that settle the group, and history.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const INDEX = 'groups';
const CURRENT = 'current';
const MAX_GROUPS = 30;
const MAX_ITEMS = 300;
const MAX_MEMBERS = 20;
const DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

let currency = 'USD';
/** @type {{ id: string, name: string }[]} */
let index = [];
let currentId = '';
/** @type {{ name: string, members: string[], items: any[] } | null} */
let group = null;
let confirming = '';
/** @type {ReturnType<typeof setTimeout> | undefined} */
let confirmTimer;

function money(cents) {
  if (!Number.isFinite(cents)) return '–';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text) {
  $('note').textContent = text;
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function saveGroup() {
  if (!group || !currentId) return;
  try {
    group.items = group.items.slice(-MAX_ITEMS);
    await dash.storage.set(`g:${currentId}`, group);
  } catch (err) {
    say(`Could not save (${err.code ?? 'storage error'})`);
  }
}

async function saveIndex() {
  try {
    await dash.storage.set(INDEX, index);
    await dash.storage.set(CURRENT, currentId);
  } catch (err) {
    say(`Could not save (${err.code ?? 'storage error'})`);
  }
}

/** Equal shares to the cent; the leftover cents go to the first people in the list. */
function shares(cents, people) {
  const base = Math.floor(cents / people.length);
  let left = cents - base * people.length;
  return people.map((p) => {
    const extra = left > 0 ? 1 : 0;
    left -= extra;
    return [p, base + extra];
  });
}

/** Positive balance: the group owes this person. */
function balances() {
  const map = new Map((group?.members ?? []).map((m) => [m, 0]));
  for (const item of group?.items ?? []) {
    if (item.kind === 'payment') {
      map.set(item.by, (map.get(item.by) ?? 0) + item.cents);
      map.set(item.to, (map.get(item.to) ?? 0) - item.cents);
    } else {
      map.set(item.by, (map.get(item.by) ?? 0) + item.cents);
      for (const [p, share] of shares(item.cents, item.split))
        map.set(p, (map.get(p) ?? 0) - share);
    }
  }
  return map;
}

/** Greedy matching of the biggest debtor with the biggest creditor: at most n − 1 payments. */
function plan(map) {
  const owed = [...map].filter(([, v]) => v > 0).map(([p, v]) => ({ p, v }));
  const owing = [...map].filter(([, v]) => v < 0).map(([p, v]) => ({ p, v: -v }));
  const out = [];
  while (owed.length && owing.length) {
    owed.sort((a, b) => b.v - a.v);
    owing.sort((a, b) => b.v - a.v);
    const pay = Math.min(owed[0].v, owing[0].v);
    out.push({ from: owing[0].p, to: owed[0].p, cents: pay });
    owed[0].v -= pay;
    owing[0].v -= pay;
    if (owed[0].v === 0) owed.shift();
    if (owing[0].v === 0) owing.shift();
  }
  return out;
}

function drawGroupList() {
  $('group').replaceChildren(
    ...(index.length
      ? index.map((g) => {
          const option = document.createElement('option');
          option.value = g.id;
          option.textContent = g.name;
          option.selected = g.id === currentId;
          return option;
        })
      : [Object.assign(document.createElement('option'), { textContent: 'No groups yet' })]),
  );
}

function drawBalances(map) {
  const rows = [...map].sort((a, b) => b[1] - a[1]);
  const top = Math.max(1, ...rows.map(([, v]) => Math.abs(v)));
  $('balances').replaceChildren(
    ...rows.map(([p, v]) => {
      const li = el('li');
      const axis = el('span', 'axis');
      axis.setAttribute('role', 'img');
      axis.setAttribute(
        'aria-label',
        v >= 0 ? `${p} is owed ${money(v)}` : `${p} owes ${money(-v)}`,
      );
      if (v !== 0) {
        const barEl = el('span', v > 0 ? 'up' : 'down');
        barEl.style.width = `${(Math.abs(v) / top) * 50}%`;
        axis.append(barEl);
      }
      li.append(
        priv(el('span', 'who', p)),
        axis,
        priv(el('span', `amt ${v > 0 ? 'pos' : v < 0 ? 'neg' : 'muted'}`, money(v))),
      );
      return li;
    }),
  );
  const steps = plan(map);
  $('plan').replaceChildren(
    ...(steps.length
      ? steps.map((s) => {
          const li = el('li');
          const button = el('button', 'small', 'Paid');
          button.type = 'button';
          button.setAttribute('aria-label', `Record that ${s.from} paid ${s.to}`);
          button.addEventListener('click', () => {
            group?.items.push({
              id: newId(),
              kind: 'payment',
              by: s.from,
              to: s.to,
              cents: s.cents,
              at: Date.now(),
            });
            draw();
            saveGroup();
            say(`Recorded: ${s.from} paid ${s.to} ${money(s.cents)}`);
          });
          li.append(
            priv(el('span', 'label', `${s.from} pays ${s.to}`)),
            priv(el('span', 'amt', money(s.cents))),
            button,
          );
          return li;
        })
      : [
          el('li', 'empty', group?.items.length ? 'Everyone is even.' : 'Add an expense to start.'),
        ]),
  );
}

function drawHistory() {
  const items = [...(group?.items ?? [])].reverse();
  $('history').replaceChildren(
    ...(items.length
      ? items.map((item) => {
          const li = el('li');
          const remove = el('button', `small${confirming === item.id ? ' confirm' : ''}`);
          remove.type = 'button';
          remove.textContent = confirming === item.id ? 'Confirm' : 'Remove';
          remove.addEventListener('click', () => removeItem(item.id));
          const payment = item.kind === 'payment';
          li.append(
            priv(
              el(
                'span',
                'label',
                payment ? `${item.by} paid ${item.to}` : String(item.desc || 'Expense'),
              ),
            ),
            priv(el('span', 'amt', money(item.cents))),
            remove,
            priv(
              el(
                'span',
                'meta',
                payment
                  ? `${DATE.format(item.at)} · payment`
                  : `${DATE.format(item.at)} · paid by ${item.by} · split ${item.split.length} ways`,
              ),
            ),
          );
          return li;
        })
      : [el('li', 'empty', 'Nothing yet.')]),
  );
}

function drawForm() {
  const members = group?.members ?? [];
  const payer = $('payer').value;
  $('payer').replaceChildren(
    ...members.map((m) => {
      const option = document.createElement('option');
      option.value = m;
      option.textContent = m;
      option.selected = m === payer;
      return option;
    }),
  );
  const ticked = new Set(
    [...$('split').querySelectorAll('input:checked')].map((i) => /** @type {any} */ (i).value),
  );
  const fresh = ticked.size === 0;
  $('split').replaceChildren(
    el('legend', '', 'Split between'),
    ...members.map((m) => {
      const label = el('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = m;
      box.checked = fresh || ticked.has(m);
      label.append(box, m);
      return label;
    }),
  );
}

function draw() {
  drawGroupList();
  const has = Boolean(group);
  $('add').hidden = !has;
  $('member').disabled = !has;
  $('addMember').disabled = !has;
  if (!group) {
    $('newForm').hidden = false;
    $('balances').replaceChildren(
      el('li', 'empty', 'Create a group to start: a name and its members.'),
    );
    $('plan').replaceChildren();
    $('history').replaceChildren();
    $('spent').textContent = '';
    return;
  }
  const spent = group.items.filter((i) => i.kind !== 'payment').reduce((s, i) => s + i.cents, 0);
  $('spent').textContent = `${group.members.length} people · ${money(spent)} spent`;
  drawBalances(balances());
  drawHistory();
  drawForm();
}

function removeItem(id) {
  clearTimeout(confirmTimer);
  if (confirming !== id) {
    confirming = id;
    confirmTimer = setTimeout(() => {
      confirming = '';
      drawHistory();
    }, 4000);
    return drawHistory();
  }
  confirming = '';
  if (group) group.items = group.items.filter((i) => i.id !== id);
  draw();
  saveGroup();
  say('Removed');
}

/** @returns {any} */
function clean(stored) {
  if (!stored || typeof stored !== 'object' || !Array.isArray(stored.members)) return null;
  const members = stored.members.filter((m) => typeof m === 'string').slice(0, MAX_MEMBERS);
  const items = (Array.isArray(stored.items) ? stored.items : []).filter(
    (i) =>
      i &&
      Number.isFinite(i.cents) &&
      typeof i.by === 'string' &&
      (i.kind === 'payment'
        ? typeof i.to === 'string'
        : Array.isArray(i.split) && i.split.length > 0),
  );
  return { name: String(stored.name ?? 'Group'), members, items };
}

async function open(id) {
  currentId = id;
  confirming = '';
  try {
    group = id ? clean(await dash.storage.get(`g:${id}`)) : null;
  } catch (err) {
    group = null;
    say(`Could not read storage (${err.code ?? 'error'})`);
  }
  $('split').replaceChildren();
  draw();
}

$('group').addEventListener('change', async () => {
  await open(String($('group').value));
  saveIndex();
});

$('newToggle').addEventListener('click', () => {
  $('newForm').hidden = !$('newForm').hidden;
  if (!$('newForm').hidden) $('newName').focus();
});

$('newForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = String($('newName').value ?? '')
    .trim()
    .slice(0, 40);
  const members = [
    ...new Set(
      String($('newMembers').value ?? '')
        .split(',')
        .map((m) => m.trim().slice(0, 30))
        .filter(Boolean),
    ),
  ].slice(0, MAX_MEMBERS);
  if (!name || members.length < 2) return say('Give the group a name and at least two members');
  if (index.length >= MAX_GROUPS) return say(`Up to ${MAX_GROUPS} groups`);
  const id = newId();
  index.push({ id, name });
  currentId = id;
  group = { name, members, items: [] };
  $('newName').value = '';
  $('newMembers').value = '';
  $('newForm').hidden = true;
  $('split').replaceChildren();
  draw();
  await saveGroup();
  await saveIndex();
  say(`Created ${name}`);
});

$('addMember').addEventListener('click', () => {
  const name = String($('member').value ?? '')
    .trim()
    .slice(0, 30);
  if (!group || !name) return;
  if (group.members.includes(name)) return say(`${name} is already in the group`);
  if (group.members.length >= MAX_MEMBERS) return say(`Up to ${MAX_MEMBERS} members`);
  group.members.push(name);
  $('member').value = '';
  draw();
  saveGroup();
});

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!group) return;
  const desc = String($('desc').value ?? '')
    .trim()
    .slice(0, 50);
  const value = Number.parseFloat(String($('amount').value ?? ''));
  const by = String($('payer').value ?? '');
  const split = [...$('split').querySelectorAll('input:checked')].map(
    (i) => /** @type {any} */ (i).value,
  );
  if (!desc || !Number.isFinite(value) || value <= 0)
    return say('Enter what it was for and an amount');
  if (!group.members.includes(by)) return say('Pick who paid');
  if (split.length === 0) return say('Tick at least one person to split between');
  group.items.push({
    id: newId(),
    kind: 'expense',
    desc,
    by,
    split,
    cents: Math.round(value * 100),
    at: Date.now(),
  });
  $('desc').value = '';
  $('amount').value = '';
  draw();
  saveGroup();
  say(`Added ${desc}, ${money(Math.round(value * 100))}`);
});

function setProps(props) {
  const code = String(props.currency ?? 'USD')
    .trim()
    .toUpperCase();
  currency = /^[A-Z]{3}$/u.test(code) ? code : 'USD';
}

async function start() {
  try {
    const stored = await dash.storage.get(INDEX);
    if (Array.isArray(stored))
      index = stored
        .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string')
        .slice(0, MAX_GROUPS);
    const last = await dash.storage.get(CURRENT);
    const id = index.some((g) => g.id === last) ? String(last) : (index[0]?.id ?? '');
    await open(id);
  } catch (err) {
    say(`Could not read storage (${err.code ?? 'error'})`);
    draw();
  }
}

setProps(dash.props);
dash.onProps((props) => {
  setProps(props);
  draw();
});
start();
