// Envelope budgeting for this month, kept in dash.storage: income goes into Ready to fill,
// envelopes are filled from it and spent from, and each shows what is left. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const KEY = 'tx';
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const KINDS = new Set(['in', 'fill', 'spend']);

/** @type {{ id: string, d: string, k: string, a: number, e: string }[]} */
let tx = [];
/** @type {{ currency: string, envelopes: { name: string, plan: number }[] }} */
let settings = { currency: 'USD', envelopes: [] };
let message = '';

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = (d) => dayKey(d).slice(0, 7);
const round = (n) => Math.round(n * 100) / 100;

function money(value) {
  const whole = Number.isInteger(round(value));
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: settings.currency,
      minimumFractionDigits: whole ? 0 : undefined,
    }).format(value);
  } catch {
    return `${value.toLocaleString('en', { maximumFractionDigits: 2 })} ${settings.currency}`;
  }
}

function parseEnvelopes(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const m = /^(.*?)(?:=\s*([\d.,]+))?\s*$/u.exec(String(raw).trim());
    const name = (m?.[1] ?? '').trim().slice(0, 30);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const plan = Number(String(m?.[2] ?? '0').replace(/,/gu, ''));
    out.push({ name, plan: Number.isFinite(plan) && plan > 0 ? plan : 0 });
  }
  return out.length ? out.slice(0, 30) : [{ name: 'Everything', plan: 0 }];
}

function clean(list) {
  return (Array.isArray(list) ? list : [])
    .filter((t) => t && DAY.test(String(t.d)) && KINDS.has(t.k) && Number(t.a) > 0)
    .map((t) => ({
      id: String(t.id ?? Math.random().toString(36).slice(2)),
      d: String(t.d),
      k: String(t.k),
      a: round(Number(t.a)),
      e: String(t.e ?? '').slice(0, 30),
    }));
}

/** This month's totals: income, Ready to fill and each envelope's filled, spent and left. */
function month() {
  const key = monthKey(new Date());
  const mine = tx.filter((t) => t.d.startsWith(key));
  const env = new Map(settings.envelopes.map((e) => [e.name, { ...e, filled: 0, spent: 0 }]));
  let income = 0;
  let filled = 0;
  let spent = 0;
  for (const t of mine) {
    if (t.k === 'in') income += t.a;
    else {
      if (!env.has(t.e)) env.set(t.e, { name: t.e, plan: 0, filled: 0, spent: 0 });
      const e = env.get(t.e);
      if (t.k === 'fill') {
        e.filled += t.a;
        filled += t.a;
      } else {
        e.spent += t.a;
        spent += t.a;
      }
    }
  }
  return { mine, income, filled, spent, ready: round(income - filled), env: [...env.values()] };
}

function render() {
  const now = new Date();
  const m = month();
  $('month').textContent = now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  $('ready').textContent = `Ready to fill ${money(m.ready)}`;
  $('ready').classList.toggle('neg', m.ready < 0);
  $('ready').classList.toggle('pos', m.ready > 0);
  $('totals').textContent =
    `Income ${money(m.income)} · in envelopes ${money(m.filled)} · spent ${money(m.spent)}`;
  $('envelopes').replaceChildren(
    ...m.env.map((e) => {
      const left = round(e.filled - e.spent);
      const li = document.createElement('li');
      li.classList.toggle('over', left < 0);
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'name';
      name.textContent = e.name;
      name.title = 'Pick this envelope';
      name.addEventListener('click', () => {
        $('envelope').value = e.name;
        $('amount').focus();
      });
      const amount = document.createElement('span');
      amount.className = 'left';
      amount.textContent = left < 0 ? `${money(-left)} over` : `${money(left)} left`;
      const sub = document.createElement('small');
      sub.textContent =
        e.plan > e.filled
          ? `of ${money(e.filled)} · plan ${money(e.plan)}`
          : `of ${money(e.filled)}`;
      const bar = document.createElement('span');
      bar.className = 'bar';
      bar.setAttribute('role', 'meter');
      bar.setAttribute('aria-label', `${e.name}: share spent`);
      const share = e.filled > 0 ? Math.min(100, (e.spent / e.filled) * 100) : e.spent ? 100 : 0;
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.round(share)));
      const fill = document.createElement('span');
      fill.style.width = `${share}%`;
      bar.append(fill);
      li.append(name, amount, bar, sub);
      return li;
    }),
  );
  $('undo').disabled = m.mine.length === 0;
  $('envelope').disabled = $('kind').value === 'in';
  $('status').textContent = message;
}

function say(text) {
  message = text;
  $('status').textContent = text;
}

function save() {
  // Keep this month and the one before; older months are dropped.
  const now = new Date();
  const keep = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  tx = tx.filter((t) => t.d.slice(0, 7) >= keep);
  render();
  dash.storage
    .set(KEY, tx)
    .catch((err) => say(`Could not save (${err?.code ?? 'storage error'}).`));
}

function add(k, a, e) {
  tx.push({
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    d: dayKey(new Date()),
    k,
    a: round(a),
    e: k === 'in' ? '' : e,
  });
}

function applyProps(props) {
  const currency = String(props.currency ?? '')
    .trim()
    .toUpperCase();
  settings = {
    currency: /^[A-Z]{3}$/u.test(currency) ? currency : 'USD',
    envelopes: parseEnvelopes(props.envelopes),
  };
  const select = $('envelope');
  const chosen = select.value;
  select.replaceChildren(
    ...settings.envelopes.map((e) => {
      const o = document.createElement('option');
      o.value = e.name;
      o.textContent = e.name;
      return o;
    }),
  );
  if (settings.envelopes.some((e) => e.name === chosen)) select.value = chosen;
  render();
}

$('kind').addEventListener('change', () => {
  $('envelope').disabled = $('kind').value === 'in';
});

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const a = round(Number($('amount').value));
  if (!Number.isFinite(a) || a <= 0) return;
  const k = $('kind').value;
  const e = $('envelope').value;
  const ready = month().ready;
  if (k === 'fill' && a > ready + 0.001) {
    say(ready > 0 ? `Only ${money(ready)} is ready to fill.` : 'Add income first.');
    return;
  }
  add(k, a, e);
  message = k === 'in' ? `${money(a)} is ready to fill.` : '';
  $('amount').value = '';
  save();
});

$('plan').addEventListener('click', () => {
  const m = month();
  let ready = m.ready;
  let done = 0;
  for (const e of m.env) {
    const need = round(e.plan - e.filled);
    if (need <= 0 || ready <= 0) continue;
    const a = round(Math.min(need, ready));
    add('fill', a, e.name);
    ready = round(ready - a);
    done += a;
  }
  if (done === 0) {
    say(m.ready <= 0 ? 'Add income first.' : 'Every envelope is filled to plan.');
    return;
  }
  message = `Filled ${money(done)}${ready > 0 ? '' : '; Ready to fill is used up'}.`;
  save();
});

$('undo').addEventListener('click', () => {
  const key = monthKey(new Date());
  for (let i = tx.length - 1; i >= 0; i--) {
    if (!tx[i].d.startsWith(key)) continue;
    tx.splice(i, 1);
    message = '';
    save();
    return;
  }
});

applyProps(dash.props);
dash.onProps(applyProps);
dash.storage
  .get(KEY)
  .then((stored) => {
    tx = clean(stored);
    render();
  })
  .catch(() => render());
// A new month starts with empty envelopes without a reload.
setInterval(render, 60_000);
