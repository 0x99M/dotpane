// Several Ethereum wallets from Etherscan (your key): every 10 minutes one call for all ETH
// balances, one for gas, one for the chosen wallet's transactions; its ERC-20 tokens every 3 hours
// (kept in dash.storage) and the ETH price hourly. At most 3 calls a second, Etherscan's free limit.
const API = 'https://api.etherscan.io/v2/api?chainid=1';
const KEY = '&apikey={{secrets.ETHERSCAN_KEY}}';
const HOUR = 3_600_000;
const TOKEN_EVERY = 3 * HOUR;
const MAX_TOKENS = 6;
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => /** @type {any} */ (document.getElementById(id));

/** @type {{ name: string, address: string }[]} */
let wallets = [];
let selected = '';
let kind = 'eth';
let price = { usd: NaN, at: 0 };
/** @type {Record<string, number>} */
let balances = {};
/** @type {any[]} */
let txs = [];
/** @type {{ at: number, list: any[], transfers: any[] } | null} */
let tokens = null;

// --- pacing: never more than 3 calls in any 1.1 s window ---
/** @type {number[]} */
let stamps = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function slot() {
  for (;;) {
    const now = Date.now();
    stamps = stamps.filter((t) => now - t < 1100);
    if (stamps.length < 3) {
      stamps.push(now);
      return;
    }
    await sleep(1110 - (now - stamps[0]));
  }
}

/** Etherscan answers 200 with status "0" on errors; "No transactions found" is an empty list. */
async function call(query) {
  await slot();
  const res = await dash.fetch(`${API}&${query}${KEY}`, { cache: 60 });
  if (!res.ok) throw Object.assign(new Error(`Etherscan answered ${res.status}`), { shown: true });
  /** @type {any} */
  const body = await res.json();
  if (body?.status === '1') return body.result;
  if (/no (transactions|records|token transfers) found/iu.test(String(body?.message ?? '')))
    return [];
  const why = typeof body?.result === 'string' ? body.result : String(body?.message ?? 'error');
  throw Object.assign(new Error(`Etherscan: ${why.slice(0, 120)}`), { shown: true });
}

/** A whole-number string in base units as a float, keeping 6 decimals exactly. */
function units(raw, decimals = 18) {
  try {
    const d = Math.max(0, Math.min(Number(decimals) || 0, 77));
    const big = BigInt(String(raw));
    if (d <= 6) return Number(big) / 10 ** d;
    return Number(big / 10n ** BigInt(d - 6)) / 1e6;
  } catch {
    return NaN;
  }
}

function amount(v, unit) {
  if (!Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  const digits = abs === 0 ? 0 : abs >= 1000 ? 2 : abs >= 1 ? 4 : 6;
  return `${v.toLocaleString('en-US', { maximumFractionDigits: digits })} ${unit}`;
}

const usd = (v) =>
  Number.isFinite(v)
    ? v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
    : '';

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : 'contract creation');
const gwei = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? (n >= 10 ? n.toFixed(0) : n.toFixed(2)) : '–';
};

function ago(unix) {
  const min = Math.round((Date.now() / 1000 - Number(unix)) / 60);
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

function failText(err) {
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Etherscan API key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Etherscan took too long — trying again soon';
  if (code) return `Etherscan call failed (${code})`;
  return err?.shown ? err.message : 'Could not read Etherscan';
}

const nameOf = (address) =>
  wallets.find((w) => w.address.toLowerCase() === address.toLowerCase())?.name || short(address);

// --- drawing ---
function drawTotals() {
  const sum = wallets.reduce((s, w) => s + (balances[w.address.toLowerCase()] ?? 0), 0);
  $('total').textContent = amount(sum, 'ETH');
  $('totalUsd').textContent = Number.isFinite(price.usd)
    ? `${usd(sum * price.usd)} · ETH ${usd(price.usd)}`
    : '';
}

function drawWallets() {
  const sum = wallets.reduce((s, w) => s + (balances[w.address.toLowerCase()] ?? 0), 0);
  if (wallets.length === 0) {
    $('wallets').replaceChildren(el('li', 'empty', 'Add Ethereum addresses in the pane settings.'));
    return;
  }
  $('wallets').replaceChildren(
    ...wallets.map((w) => {
      const v = balances[w.address.toLowerCase()];
      const li = el('li');
      const button = el('button', 'wallet');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(w.address === selected));
      button.title = `Show ${w.name || w.address} in Activity and Tokens`;
      const value = Number.isFinite(v) ? amount(v, 'ETH') : '–';
      const share = el('span', 'share');
      const fill = el('span');
      fill.style.width = `${sum > 0 && Number.isFinite(v) ? Math.max((v / sum) * 100, 1) : 0}%`;
      share.append(fill);
      button.append(
        el('span', 'name', w.name || short(w.address)),
        el('span', 'right', value),
        el('span', 'mono', w.address),
        el(
          'span',
          'sub',
          Number.isFinite(v) && Number.isFinite(price.usd) ? usd(v * price.usd) : '',
        ),
        share,
      );
      button.addEventListener('click', () => choose(w.address));
      li.append(button);
      return li;
    }),
  );
}

function txRow(tx, value, unit) {
  const me = selected.toLowerCase();
  const out = String(tx.from).toLowerCase() === me;
  const li = el('li');
  li.title = String(tx.hash ?? '');
  const other = out ? tx.to || tx.contractAddress : tx.from;
  const left = el('span', 'name');
  left.append(`${out ? '↑ to' : '↓ from'} `, el('span', 'mono', short(other)));
  const right = el(
    'span',
    `right ${out ? '' : 'in'}`,
    `${out && value > 0 ? '−' : '+'}${amount(value, unit)}`,
  );
  const meta = el('span', 'sub', ago(tx.timeStamp));
  if (tx.functionName) meta.append(` · ${String(tx.functionName).split('(')[0]}`);
  if (tx.isError === '1') meta.append(' · ', el('span', 'failed', 'failed'));
  li.append(left, right, meta);
  return li;
}

function drawActivity() {
  $('actWho').textContent = selected ? nameOf(selected) : '';
  for (const b of document.querySelectorAll('[data-kind]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-kind') === kind));
  const rows =
    kind === 'eth'
      ? txs.map((tx) => txRow(tx, units(tx.value), 'ETH'))
      : (tokens?.transfers ?? []).map((tx) =>
          txRow(tx, units(tx.value, tx.tokenDecimal), String(tx.tokenSymbol || 'tokens')),
        );
  $('activity').replaceChildren(
    ...(rows.length
      ? rows
      : [el('li', 'empty', kind === 'eth' ? 'No transactions yet.' : 'No token transfers found.')]),
  );
}

function drawTokens() {
  $('tokWho').textContent = selected ? nameOf(selected) : '';
  $('tokAt').textContent = tokens ? `Checked ${ago(tokens.at / 1000)}` : '';
  const list = tokens?.list ?? [];
  $('tokens').replaceChildren(
    ...(list.length
      ? list.map((t) => {
          const li = el('li');
          li.append(
            el('span', 'name', String(t.name || t.symbol)),
            el('span', 'right', amount(units(t.balance, t.decimals), String(t.symbol || ''))),
            el('span', 'mono', String(t.contract)),
          );
          return li;
        })
      : [
          el(
            'li',
            'empty',
            tokens ? 'No ERC-20 tokens seen in recent transfers.' : 'Reading token balances…',
          ),
        ]),
  );
}

function drawGas(g) {
  if (!g) return;
  $('gSafe').textContent = gwei(g.SafeGasPrice);
  $('gPropose').textContent = gwei(g.ProposeGasPrice);
  $('gFast').textContent = gwei(g.FastGasPrice);
  $('gBase').textContent = gwei(g.suggestBaseFee);
  $('gasPill').hidden = false;
  $('gasPill').textContent = `⛽ ${gwei(g.ProposeGasPrice)} gwei`;
  $('gBlock').textContent = g.LastBlock
    ? `As of block ${Number(g.LastBlock).toLocaleString('en-US')}`
    : '';
  const ratios = String(g.gasUsedRatio ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isFinite(n));
  const svg = $('ratio');
  const w = ratios.length ? 100 / ratios.length : 0;
  const line = document.createElementNS(SVG, 'line');
  line.setAttribute('x1', '0');
  line.setAttribute('x2', '100');
  line.setAttribute('y1', '20');
  line.setAttribute('y2', '20');
  svg.replaceChildren(
    ...ratios.map((r, i) => {
      const rect = document.createElementNS(SVG, 'rect');
      const h = Math.max(Math.min(r, 1) * 40, 0.5);
      rect.setAttribute('x', String(i * w + w * 0.15));
      rect.setAttribute('width', String(w * 0.7));
      rect.setAttribute('y', String(40 - h));
      rect.setAttribute('height', String(h));
      if (r > 0.5) rect.setAttribute('class', 'high');
      const title = document.createElementNS(SVG, 'title');
      title.textContent = `${Math.round(r * 100)}% full`;
      rect.append(title);
      return rect;
    }),
    line,
  );
}

function showTab(name) {
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === name));
  for (const id of ['Wallets', 'Activity', 'Tokens', 'Gas']) $(id).hidden = id !== name;
}

// --- loading ---
async function loadTokens(address, force = false) {
  const key = `tokens:${address.toLowerCase()}`;
  /** @type {any} */
  const kept = await dash.storage.get(key).catch(() => undefined);
  if (kept && !force && Date.now() - kept.at < TOKEN_EVERY) {
    if (address === selected) tokens = kept;
    return;
  }
  /** @type {any[]} */
  const transfers = await call(
    `module=account&action=tokentx&address=${address}&page=1&offset=100&sort=desc`,
  );
  /** @type {Map<string, any>} */
  const seen = new Map();
  for (const t of transfers) {
    const c = String(t.contractAddress).toLowerCase();
    if (!seen.has(c) && seen.size < MAX_TOKENS)
      seen.set(c, {
        contract: c,
        name: t.tokenName,
        symbol: t.tokenSymbol,
        decimals: Number(t.tokenDecimal) || 0,
      });
  }
  const list = await Promise.all(
    [...seen.values()].map(async (t) => ({
      ...t,
      balance: String(
        await call(
          `module=account&action=tokenbalance&contractaddress=${t.contract}&address=${address}&tag=latest`,
        ),
      ),
    })),
  );
  const keep = transfers.slice(0, 25).map((t) => ({
    hash: t.hash,
    timeStamp: t.timeStamp,
    from: t.from,
    to: t.to,
    value: t.value,
    tokenSymbol: t.tokenSymbol,
    tokenDecimal: t.tokenDecimal,
    functionName: t.functionName,
  }));
  const fresh = {
    at: Date.now(),
    list: list.filter((t) => units(t.balance, t.decimals) > 0),
    transfers: keep,
  };
  await dash.storage.set(key, fresh);
  if (address === selected) tokens = fresh;
}

async function loadSelected() {
  const asked = selected;
  if (!asked) return;
  const list = await call(
    `module=account&action=txlist&address=${asked}&page=1&offset=25&sort=desc`,
  );
  if (asked !== selected) return;
  txs = Array.isArray(list) ? list : [];
  drawActivity();
}

async function load() {
  if (wallets.length === 0) {
    drawWallets();
    return say('Add up to five Ethereum addresses in the pane settings', true);
  }
  try {
    const all = wallets.map((w) => w.address).join(',');
    const [multi, gas] = await Promise.all([
      call(`module=account&action=balancemulti&address=${all}&tag=latest`),
      call('module=gastracker&action=gasoracle'),
      loadSelected(),
    ]);
    balances = {};
    for (const b of Array.isArray(multi) ? multi : [])
      balances[String(b.account).toLowerCase()] = units(b.balance);
    drawWallets();
    drawTotals();
    drawGas(gas);
    say(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    if (Date.now() - price.at > HOUR) {
      const p = await call('module=stats&action=ethprice');
      price = { usd: Number(p?.ethusd), at: Date.now() };
      drawWallets();
      drawTotals();
    }
    await loadTokens(selected);
    drawTokens();
    drawActivity();
  } catch (err) {
    say(failText(err), true);
  }
}

async function choose(address) {
  selected = address;
  tokens = null;
  txs = [];
  drawWallets();
  drawActivity();
  drawTokens();
  void dash.storage.set('selected', address);
  try {
    await loadSelected();
    await loadTokens(address);
    drawTokens();
    drawActivity();
  } catch (err) {
    say(failText(err), true);
  }
}

function setProps(props) {
  const raw = Array.isArray(props.addresses) ? props.addresses : [];
  wallets = [];
  for (const line of raw) {
    const m = /0x[0-9a-fA-F]{40}/u.exec(String(line));
    if (!m || wallets.some((w) => w.address.toLowerCase() === m[0].toLowerCase())) continue;
    const name = String(line)
      .slice(0, m.index)
      .replace(/[:\s=-]+$/u, '')
      .trim();
    wallets.push({ name, address: m[0] });
    if (wallets.length === 5) break;
  }
  if (!wallets.some((w) => w.address === selected)) selected = wallets[0]?.address ?? '';
  const start = String(props.tab ?? 'Wallets');
  showTab(['Wallets', 'Activity', 'Tokens', 'Gas'].includes(start) ? start : 'Wallets');
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => showTab(b.getAttribute('data-tab') ?? 'Wallets'));
for (const b of document.querySelectorAll('[data-kind]'))
  b.addEventListener('click', () => {
    kind = b.getAttribute('data-kind') ?? 'eth';
    drawActivity();
  });

async function start() {
  setProps(dash.props);
  /** @type {any} */
  const kept = await dash.storage.get('selected').catch(() => undefined);
  if (typeof kept === 'string' && wallets.some((w) => w.address === kept)) selected = kept;
  drawWallets();
  dash.refresh(600, load);
}

dash.onProps((props) => {
  setProps(props);
  load();
});
void start();
