// Shows one Bitcoin address from mempool.space's keyless API: its balance (confirmed plus
// mempool) and the latest transactions with what each added to or took from the address.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => document.getElementById(id);
const API = 'https://mempool.space/api';
const ADDRESS = /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/u;
let address = '';
let unit = 'BTC';

function amount(sats, signed = false) {
  if (!Number.isFinite(sats)) return '–';
  const sign = sats > 0 ? (signed ? '+' : '') : sats < 0 ? '−' : '';
  const abs = Math.abs(sats);
  if (unit === 'sats') return `${sign}${abs.toLocaleString('en-US')} sats`;
  const btc = (abs / 1e8).toLocaleString('en-US', {
    minimumFractionDigits: abs === 0 ? 0 : 2,
    maximumFractionDigits: 8,
  });
  return `${sign}${btc} BTC`;
}

function ago(unix) {
  const min = Math.round((Date.now() / 1000 - unix) / 60);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  const days = Math.round(min / 1440);
  if (days < 60) return `${days} d ago`;
  return new Date(unix * 1000).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** What a transaction did to this address, in satoshis. */
function net(tx) {
  let sum = 0;
  for (const out of tx.vout ?? []) if (out.scriptpubkey_address === address) sum += out.value ?? 0;
  for (const input of tx.vin ?? [])
    if (input.prevout?.scriptpubkey_address === address) sum -= input.prevout.value ?? 0;
  return sum;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function errorText(err) {
  if (err.status === 400) return 'mempool.space does not know this address — check it';
  if (err.status === 429) return 'mempool.space is busy — trying again later';
  if (err.status) return `mempool.space answered ${err.status}`;
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'mempool.space took too long — trying again soon';
  return err.code ? `mempool.space call failed (${err.code})` : 'Could not read the address';
}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 300 });
  if (!res.ok) throw Object.assign(new Error('mempool.space'), { status: res.status });
  return res.json();
}

function row(tx) {
  const sats = net(tx);
  const confirmed = tx.status?.confirmed === true;
  const li = document.createElement('li');
  li.className = `${sats >= 0 ? 'in' : 'out'}${confirmed ? '' : ' pending'}`;
  const a = document.createElement('a');
  a.href = `https://mempool.space/tx/${encodeURIComponent(String(tx.txid ?? ''))}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = String(tx.txid ?? '');
  const dir = document.createElement('span');
  dir.className = 'dir';
  dir.textContent = sats >= 0 ? '↓' : '↑';
  dir.setAttribute('aria-label', sats >= 0 ? 'Received' : 'Sent');
  const value = document.createElement('span');
  value.className = 'amount';
  value.textContent = amount(sats, true);
  const when = document.createElement('span');
  when.className = 'when';
  const time = tx.status?.block_time;
  when.textContent = !confirmed ? 'Pending' : Number.isFinite(time) ? ago(time) : 'Confirmed';
  a.append(dir, value, when);
  li.append(a);
  return li;
}

function clear() {
  $('balance').textContent = '–';
  $('sub').textContent = '';
  $('txs').replaceChildren();
}

async function load() {
  const asked = address;
  $('addr').textContent = asked ? `${asked.slice(0, 8)}…${asked.slice(-6)}` : '';
  $('addr').title = asked;
  if (!ADDRESS.test(asked)) {
    clear();
    say(
      asked ? 'That does not look like a Bitcoin address' : 'Add a Bitcoin address in settings',
      true,
    );
    return;
  }
  try {
    /** @type {[any, any[]]} */
    const [info, txs] = await Promise.all([
      get(`/address/${encodeURIComponent(asked)}`),
      get(`/address/${encodeURIComponent(asked)}/txs`),
    ]);
    if (asked !== address) return;
    const chain = info.chain_stats ?? {};
    const pool = info.mempool_stats ?? {};
    const confirmed = (chain.funded_txo_sum ?? 0) - (chain.spent_txo_sum ?? 0);
    const pending = (pool.funded_txo_sum ?? 0) - (pool.spent_txo_sum ?? 0);
    $('balance').textContent = amount(confirmed + pending);
    const count = (chain.tx_count ?? 0) + (pool.tx_count ?? 0);
    const parts = [`${count.toLocaleString('en-US')} transaction${count === 1 ? '' : 's'}`];
    if (pending !== 0) parts.push(`${amount(pending, true)} pending`);
    parts.push(`${amount(chain.funded_txo_sum ?? 0)} received in all`);
    $('sub').textContent = parts.join(' · ');
    const list = Array.isArray(txs) ? txs.slice(0, 10) : [];
    $('txs').replaceChildren(...list.map(row));
    const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(list.length === 0 ? 'No transactions yet' : `Updated ${now}`);
  } catch (err) {
    if (asked !== address) return;
    clear();
    say(errorText(err), true);
  }
}

function setProps(props) {
  address = String(props.address ?? '').trim();
  unit = props.unit === 'sats' ? 'sats' : 'BTC';
}

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  void load();
});
