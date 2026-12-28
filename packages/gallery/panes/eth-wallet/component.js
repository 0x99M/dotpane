// Every 10 minutes asks Etherscan (with your key) for one address's ETH balance and its 10 newest
// transactions; the ETH price in dollars is asked at most once an hour for the value line.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://api.etherscan.io/v2/api?chainid=1';
const KEY = '&apikey={{secrets.ETHERSCAN_KEY}}';
const HOUR = 3_600_000;
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let address = '';
let price = { usd: NaN, at: 0 };

/** Etherscan answers 200 with status "0" on errors; "No transactions found" is an empty list. */
async function call(query) {
  const res = await dash.fetch(`${API}&${query}${KEY}`, { cache: 60 });
  if (!res.ok) throw Object.assign(new Error(`Etherscan answered ${res.status}`), { shown: true });
  /** @type {any} */
  const body = await res.json();
  if (body?.status === '1') return body.result;
  if (/no (transactions|records) found/iu.test(String(body?.message ?? ''))) return [];
  const why = typeof body?.result === 'string' ? body.result : String(body?.message ?? 'error');
  throw Object.assign(new Error(`Etherscan: ${why.slice(0, 120)}`), { shown: true });
}

/** Wei (a decimal string) as ETH; BigInt keeps big balances exact up to 6 decimals. */
function eth(wei) {
  try {
    const micro = BigInt(String(wei)) / 1_000_000_000_000n;
    return Number(micro) / 1e6;
  } catch {
    return NaN;
  }
}

function fmtEth(v, max = 4) {
  if (!Number.isFinite(v)) return '–';
  const digits = v === 0 ? 0 : Math.abs(v) >= 1000 ? 2 : max;
  return `${v.toLocaleString('en-US', { maximumFractionDigits: digits })} ETH`;
}

const usd = (v) =>
  Number.isFinite(v)
    ? v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
    : '–';

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : 'contract creation');

function ago(unix) {
  const min = Math.round((Date.now() / 1000 - unix) / 60);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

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

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Etherscan API key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Etherscan took too long — trying again soon';
  return `Etherscan call failed (${code})`;
}

function drawTxs(txs) {
  const me = address.toLowerCase();
  if (txs.length === 0) {
    $('txs').replaceChildren(el('li', 'meta', 'No transactions yet.'));
    return;
  }
  $('txs').replaceChildren(
    ...txs.slice(0, 10).map((tx) => {
      const out = String(tx.from).toLowerCase() === me;
      const other = out ? tx.to || tx.contractAddress : tx.from;
      const value = eth(tx.value);
      const li = el('li');
      li.title = String(tx.hash ?? '');
      const dir = el('span', `dir ${out ? 'out' : 'in'}`, out ? '↑' : '↓');
      dir.setAttribute('aria-label', out ? 'Sent' : 'Received');
      const meta = el('span', 'meta', ago(Number(tx.timeStamp)));
      if (tx.functionName) meta.append(` · ${String(tx.functionName).split('(')[0]}`);
      if (tx.isError === '1') meta.append(' · ', el('span', 'failed', 'failed'));
      li.append(
        dir,
        el('span', 'who', `${out ? 'to' : 'from'} ${short(other)}`),
        el('span', 'amount', `${out && value > 0 ? '−' : ''}${fmtEth(value)}`),
        meta,
      );
      return li;
    }),
  );
}

async function load() {
  const asked = address;
  if (!/^0x[0-9a-fA-F]{40}$/u.test(asked)) {
    $('balance').textContent = '–';
    $('usd').textContent = '';
    $('txs').replaceChildren();
    return say('Put a 0x… Ethereum address in the pane settings', true);
  }
  $('link').href = `https://etherscan.io/address/${asked}`;
  try {
    const needPrice = Date.now() - price.at > HOUR;
    const [wei, txs, p] = await Promise.all([
      call(`module=account&action=balance&address=${asked}&tag=latest`),
      call(`module=account&action=txlist&address=${asked}&page=1&offset=10&sort=desc`),
      needPrice ? call('module=stats&action=ethprice') : Promise.resolve(null),
    ]);
    if (asked !== address) return;
    if (p) price = { usd: Number(p.ethusd), at: Date.now() };
    const balance = eth(wei);
    $('balance').textContent = fmtEth(balance);
    $('usd').textContent = Number.isFinite(price.usd)
      ? `${usd(balance * price.usd)} · ETH at ${usd(price.usd)}`
      : '';
    drawTxs(Array.isArray(txs) ? txs : []);
    say(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  } catch (err) {
    if (asked !== address) return;
    say(err.code ? dashText(err.code) : err.shown ? err.message : 'Could not read Etherscan', true);
  }
}

function setProps(props) {
  address = String(props.address ?? '').trim();
  const label = String(props.label ?? '').trim();
  $('name').textContent = label || (address ? short(address) : 'Ethereum wallet');
}

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  load();
});
