// A personal IOU ledger kept in pane storage: log money lent or borrowed per person, see each
// running balance and settle up (a matching entry, so history stays). No network.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const KEY = 'entries';
const MAX_ENTRIES = 400;
const DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

let currency = 'USD';
/** @type {{ id: string, who: string, cents: number, memo: string, at: number }[]} */
let entries = [];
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

const keyOf = (name) => name.trim().toLowerCase();

async function save() {
  try {
    await dash.storage.set(KEY, entries.slice(-MAX_ENTRIES));
  } catch (err) {
    say(`Could not save (${err.code ?? 'storage error'})`);
  }
}

function people() {
  /** @type {Map<string, { who: string, cents: number, last: any }>} */
  const map = new Map();
  for (const e of entries) {
    const k = keyOf(e.who);
    const p = map.get(k) ?? { who: e.who, cents: 0, last: null };
    p.cents += e.cents;
    p.last = e;
    map.set(k, p);
  }
  return [...map.values()].sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
}

function draw() {
  const list = people();
  let owed = 0;
  let owe = 0;
  for (const p of list) {
    if (p.cents > 0) owed += p.cents;
    else owe -= p.cents;
  }
  $('owed').textContent = money(owed);
  $('owe').textContent = money(owe);
  $('names').replaceChildren(
    ...list.map((p) => {
      const option = document.createElement('option');
      option.value = p.who;
      return option;
    }),
  );
  if (list.length === 0) {
    $('people').replaceChildren(el('li', 'empty', 'Nobody yet. Add a name and an amount above.'));
    return;
  }
  $('people').replaceChildren(
    ...list.map((p) => {
      const li = el('li');
      const k = keyOf(p.who);
      const amt =
        p.cents === 0
          ? el('span', 'amt muted', 'settled')
          : el(
              'span',
              `amt ${p.cents > 0 ? 'pos' : 'neg'}`,
              p.cents > 0 ? `owes you ${money(p.cents)}` : `you owe ${money(-p.cents)}`,
            );
      amt.dataset.dashPrivate = '';
      li.append(priv(el('span', 'name', p.who)), amt);
      if (p.cents !== 0) {
        const button = el('button', `settle${confirming === k ? ' confirm' : ''}`);
        button.type = 'button';
        button.textContent = confirming === k ? 'Confirm' : 'Settle';
        button.setAttribute('aria-label', `Settle up with ${p.who}`);
        button.addEventListener('click', () => settle(k, p));
        li.append(button);
      } else li.append(el('span'));
      const last = p.last;
      if (last)
        li.append(
          priv(
            el(
              'span',
              'meta',
              `${DATE.format(last.at)} · ${last.memo || (last.cents > 0 ? 'lent' : 'borrowed')} ${money(Math.abs(last.cents))}`,
            ),
          ),
        );
      return li;
    }),
  );
}

function settle(k, p) {
  clearTimeout(confirmTimer);
  if (confirming !== k) {
    confirming = k;
    confirmTimer = setTimeout(() => {
      confirming = '';
      draw();
    }, 4000);
    return draw();
  }
  confirming = '';
  entries.push({
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    who: p.who,
    cents: -p.cents,
    memo: 'settled up',
    at: Date.now(),
  });
  draw();
  save();
  say(`Settled up with ${p.who}`);
}

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const who = String($('who').value ?? '')
    .trim()
    .slice(0, 40);
  const value = Number.parseFloat(String($('amount').value ?? ''));
  if (!who || !Number.isFinite(value) || value <= 0) return say('Enter a name and an amount');
  const cents = Math.round(value * 100) * Number($('dir').value === '-1' ? -1 : 1);
  const known = people().find((p) => keyOf(p.who) === keyOf(who));
  entries.push({
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    who: known ? known.who : who,
    cents,
    memo: String($('memo').value ?? '')
      .trim()
      .slice(0, 60),
    at: Date.now(),
  });
  if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  $('amount').value = '';
  $('memo').value = '';
  draw();
  save();
  say(`Added ${money(Math.abs(cents))} ${cents > 0 ? 'owed by' : 'owed to'} ${who}`);
});

function setProps(props) {
  const code = String(props.currency ?? 'USD')
    .trim()
    .toUpperCase();
  currency = /^[A-Z]{3}$/u.test(code) ? code : 'USD';
}

async function start() {
  try {
    const stored = await dash.storage.get(KEY);
    if (Array.isArray(stored))
      entries = stored.filter(
        (e) => e && typeof e.who === 'string' && Number.isFinite(e.cents) && Number.isFinite(e.at),
      );
  } catch (err) {
    say(`Could not read storage (${err.code ?? 'error'})`);
  }
  draw();
}

setProps(dash.props);
dash.onProps((props) => {
  setProps(props);
  draw();
});
start();
