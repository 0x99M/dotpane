// Asks Mercury for your accounts every 5 minutes (with your read-only API token) and shows the total
// across open accounts, then each account with its available and current balance.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const ACCOUNTS = 'https://api.mercury.com/api/v1/accounts';

let measure = 'Available balance';
/** @type {any[]} */
let accounts = [];
let loaded = false;

const usd = (v) =>
  Number.isFinite(v) ? v.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : '–';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function errorText(err) {
  if (err.status === 401) return 'Mercury answered 401 — check the token';
  if (err.status === 403) return 'Mercury answered 403 — this token cannot read accounts';
  if (err.status === 429) return 'Mercury is limiting calls — trying again later';
  if (err.status) return `Mercury answered ${err.status}`;
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Mercury token in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Mercury took too long — trying again soon';
  return err.code ? `Mercury call failed (${err.code})` : 'Could not read your Mercury accounts';
}

/** "checking" → "Checking"; Mercury kinds are short lower-case words. */
const kindText = (k) => (k ? String(k).charAt(0).toUpperCase() + String(k).slice(1) : 'Account');

function draw() {
  if (!loaded) return;
  const current = measure === 'Current balance';
  const value = (a) => Number(current ? a.currentBalance : a.availableBalance);
  const total = accounts.reduce((s, a) => s + (Number.isFinite(value(a)) ? value(a) : 0), 0);
  $('what').textContent = `Mercury · ${current ? 'current' : 'available'}`;
  $('total').textContent = usd(total);
  $('count').textContent = `${accounts.length} account${accounts.length === 1 ? '' : 's'}`;
  if (accounts.length === 0) {
    $('accounts').replaceChildren(el('li', 'name', 'No open accounts.'));
    return;
  }
  $('accounts').replaceChildren(
    ...accounts.map((a) => {
      const li = el('li');
      const name = String(a.nickname || a.name || 'Account');
      const avail = Number(a.availableBalance);
      const cur = Number(a.currentBalance);
      const tail = String(a.accountNumber ?? '').slice(-4);
      const meta = [kindText(a.kind), tail ? `••${tail}` : ''];
      if (Number.isFinite(cur) && Number.isFinite(avail) && cur !== avail)
        meta.push(current ? `${usd(avail)} available` : `${usd(cur)} current`);
      li.append(
        el('span', 'name', name),
        el('span', 'amount', usd(value(a))),
        el('span', 'meta', meta.filter(Boolean).join(' · ')),
      );
      return li;
    }),
  );
}

async function load() {
  try {
    const res = await dash.fetch(ACCOUNTS, {
      headers: { authorization: 'Bearer {{secrets.MERCURY_TOKEN}}' },
      cache: 60,
    });
    if (!res.ok) throw Object.assign(new Error('Mercury'), { status: res.status });
    /** @type {any} */
    const body = await res.json();
    const all = Array.isArray(body?.accounts) ? body.accounts : [];
    accounts = all.filter((a) => a.status === 'active' && (a.type ?? 'mercury') === 'mercury');
    loaded = true;
    draw();
    say(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  } catch (err) {
    say(errorText(err), true);
  }
}

function setProps(props) {
  measure = String(props.measure ?? 'Available balance');
}

setProps(dash.props);
dash.refresh(300, load);
dash.onProps((props) => {
  setProps(props);
  draw();
});
