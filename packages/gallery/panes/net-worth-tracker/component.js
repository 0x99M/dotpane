// Net worth from a list of assets and debts kept in dash.storage: amounts can be edited in place,
// and the total is what you own minus what you owe. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

/** @type {{ id: string, n: string, v: number, k: 'a' | 'd' }[]} */
let rows = [];
const raw = await dash.storage.get('accounts').catch(() => undefined);
if (Array.isArray(raw))
  rows = raw
    .filter((r) => r && Number.isFinite(Number(r.v)))
    .slice(0, 50)
    .map((r) => ({
      id: String(r.id ?? Math.random().toString(36).slice(2)).slice(0, 20),
      n: String(r.n ?? '').slice(0, 40) || 'Unnamed',
      v: Math.max(0, Number(r.v)),
      k: r.k === 'd' ? 'd' : 'a',
    }));

const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('accounts', rows).catch((err) => {
      $('error').textContent = `Not saved (${err.code ?? 'error'})`;
      $('error').hidden = false;
    });
  }, 600);
}

function totals() {
  const assets = rows.filter((r) => r.k === 'a').reduce((s, r) => s + r.v, 0);
  const debts = rows.filter((r) => r.k === 'd').reduce((s, r) => s + r.v, 0);
  $('net').textContent = (assets - debts < 0 ? '−' : '') + money.format(Math.abs(assets - debts));
  $('assets').textContent = `Own ${money.format(assets)}`;
  $('debts').textContent = `Owe ${money.format(debts)}`;
}

function render() {
  const sorted = [...rows].sort((a, b) => a.k.localeCompare(b.k) || b.v - a.v);
  $('empty').hidden = rows.length > 0;
  $('list').replaceChildren(
    ...sorted.map((r) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'grow';
      name.textContent = r.n;
      const sign = document.createElement('span');
      sign.className = `sign ${r.k}`;
      sign.textContent = r.k === 'd' ? 'owe' : 'own';
      const input = document.createElement('input');
      input.inputMode = 'decimal';
      input.value = String(r.v);
      input.setAttribute('aria-label', `${r.n} amount`);
      input.addEventListener('input', () => {
        r.v = num(input.value) || 0;
        save();
        totals();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'x';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${r.n}`);
      remove.addEventListener('click', () => {
        rows = rows.filter((x) => x !== r);
        save();
        render();
      });
      li.append(name, sign, input, remove);
      return li;
    }),
  );
  totals();
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = String($('name').value).trim().slice(0, 40);
  const v = num($('amount').value);
  if (!n || !(v >= 0) || $('amount').value.trim() === '') return;
  if (rows.length >= 50) {
    $('error').textContent = 'The list holds 50 lines.';
    $('error').hidden = false;
    return;
  }
  rows.push({ id: Date.now().toString(36), n, v, k: $('kind').value === 'd' ? 'd' : 'a' });
  $('name').value = '';
  $('amount').value = '';
  save();
  render();
  $('name').focus();
});

function applyProps(props) {
  try {
    money = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: String(props.currency),
      maximumFractionDigits: 0,
    });
  } catch {
    money = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    });
  }
  render();
}
dash.onProps(applyProps);
applyProps(dash.props);
