// Several Bitcoin addresses from mempool.space's keyless API: balances and their total, and for
// the picked address its transactions (kept in dash.storage, asked again only when the count
// changes), money in and out per month, and confirmations counted from the newest block.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://mempool.space/api';
const SVG = 'http://www.w3.org/2000/svg';
const ADDRESS = /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/u;
const KEEP = 100;
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'short' });
const DATE = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** @type {{ name: string, address: string }[]} */
let wallets = [];
let unit = 'BTC';
let selected = '';
let tip = NaN;
/** @type {Map<string, any>} */
const infos = new Map();
/** @type {{ count: number, list: { id: string, net: number, t: number | null, h: number | null, fee: number }[] } | null} */
let history = null;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

function amount(sats, signed = false) {
  if (!finite(sats)) return '–';
  const sign = sats > 0 ? (signed ? '+' : '') : sats < 0 ? '−' : '';
  const abs = Math.abs(sats);
  if (unit === 'sats') return `${sign}${abs.toLocaleString('en-US')} sats`;
  const btc = (abs / 1e8).toLocaleString('en-US', {
    minimumFractionDigits: abs === 0 ? 0 : 2,
    maximumFractionDigits: 8,
  });
  return `${sign}${btc} BTC`;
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

function errorText(err) {
  if (err.status === 400) return 'mempool.space does not know an address — check the settings';
  if (err.status === 429) return 'mempool.space is busy — trying again later';
  if (err.status) return `mempool.space answered ${err.status}`;
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'mempool.space took too long — trying again soon';
  return err.code ? `mempool.space call failed (${err.code})` : 'Could not read the addresses';
}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 300 });
  if (!res.ok) throw Object.assign(new Error('mempool.space'), { status: res.status });
  return path.endsWith('/height') ? Number(await res.text()) : res.json();
}

function balanceOf(info) {
  const c = info?.chain_stats ?? {};
  const m = info?.mempool_stats ?? {};
  return (
    (c.funded_txo_sum ?? 0) -
    (c.spent_txo_sum ?? 0) +
    (m.funded_txo_sum ?? 0) -
    (m.spent_txo_sum ?? 0)
  );
}

const countOf = (info) => (info?.chain_stats?.tx_count ?? 0) + (info?.mempool_stats?.tx_count ?? 0);

/** Keeps only what the pane draws: the transaction's effect on `address`, its time and block. */
function compact(tx, address) {
  let net = 0;
  for (const out of tx.vout ?? []) if (out.scriptpubkey_address === address) net += out.value ?? 0;
  for (const input of tx.vin ?? [])
    if (input.prevout?.scriptpubkey_address === address) net -= input.prevout.value ?? 0;
  const ok = tx.status?.confirmed === true;
  return {
    id: String(tx.txid ?? ''),
    net,
    t: ok && finite(tx.status.block_time) ? tx.status.block_time : null,
    h: ok && finite(tx.status.block_height) ? tx.status.block_height : null,
    fee: finite(tx.fee) ? tx.fee : 0,
  };
}

function parseWallets(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const text = String(raw).trim();
    if (!text) continue;
    const cut = text.search(/[:|]/u);
    const address = (cut >= 0 ? text.slice(cut + 1) : text).trim();
    const name = cut >= 0 ? text.slice(0, cut).trim() : '';
    if (!out.some((w) => w.address === address))
      out.push({ name: name || `${address.slice(0, 6)}…${address.slice(-4)}`, address });
  }
  return out.slice(0, 8);
}

function drawWallets() {
  let total = 0;
  $('wallets').replaceChildren(
    ...wallets.map((w) => {
      const info = infos.get(w.address);
      const valid = ADDRESS.test(w.address);
      if (info) total += balanceOf(info);
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(w.address === selected));
      const pending = info && (info.mempool_stats?.tx_count ?? 0) > 0;
      button.append(
        el('span', 'name', w.name),
        el('span', 'bal', !valid ? 'Not valid' : info ? amount(balanceOf(info)) : '–'),
        el('small', '', pending ? `Pending · ${w.address}` : w.address),
      );
      button.addEventListener('click', () => {
        if (selected === w.address) return;
        selected = w.address;
        void dash.storage.set('selected', selected);
        drawWallets();
        void showSelected();
      });
      const li = el('li');
      li.append(button);
      return li;
    }),
  );
  $('total').textContent = infos.size > 0 ? amount(total) : '–';
}

function drawChart(list) {
  const svg = $('chart');
  /** @type {Map<string, { label: string, inn: number, out: number }>} */
  const months = new Map();
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.set(`${d.getFullYear()}-${d.getMonth()}`, { label: MONTH.format(d), inn: 0, out: 0 });
  }
  for (const tx of list) {
    const d = tx.t === null ? now : new Date(tx.t * 1000);
    const m = months.get(`${d.getFullYear()}-${d.getMonth()}`);
    if (!m) continue;
    if (tx.net >= 0) m.inn += tx.net;
    else m.out -= tx.net;
  }
  const rows = [...months.values()];
  const top = Math.max(1, ...rows.map((r) => Math.max(r.inn, r.out)));
  const w = 300 / rows.length;
  const nodes = [];
  const line = document.createElementNS(SVG, 'line');
  line.setAttribute('class', 'base');
  line.setAttribute('x1', '0');
  line.setAttribute('x2', '300');
  line.setAttribute('y1', '50');
  line.setAttribute('y2', '50');
  nodes.push(line);
  rows.forEach((r, i) => {
    for (const { value, cls } of [
      { value: r.inn, cls: 'in-bar' },
      { value: r.out, cls: 'out-bar' },
    ]) {
      if (value <= 0) continue;
      const h = Math.max((value / top) * 48, 1.5);
      const rect = document.createElementNS(SVG, 'rect');
      rect.setAttribute('class', cls);
      rect.setAttribute('x', (i * w + w * 0.2).toFixed(1));
      rect.setAttribute('width', (w * 0.6).toFixed(1));
      rect.setAttribute('y', (cls === 'in-bar' ? 50 - h : 50).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      const title = document.createElementNS(SVG, 'title');
      title.textContent = `${r.label}: ${cls === 'in-bar' ? 'received' : 'sent'} ${amount(value)}`;
      rect.append(title);
      nodes.push(rect);
    }
  });
  svg.replaceChildren(...nodes);
  $('months').replaceChildren(
    ...rows.filter((_, i) => i % 2 === 1).map((r) => el('span', '', r.label)),
  );
}

function drawTxs() {
  const list = history?.list ?? [];
  drawChart(list);
  $('txs').replaceChildren(
    ...list.map((tx) => {
      const pending = tx.h === null;
      const li = el('li', `${tx.net >= 0 ? 'in' : 'out'}${pending ? ' pending' : ''}`);
      const a = el('a');
      a.href = `https://mempool.space/tx/${encodeURIComponent(tx.id)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = tx.id;
      const conf = finite(tip) && !pending ? Math.max(tip - tx.h + 1, 1) : 0;
      a.append(
        el('span', 'amt', `${tx.net >= 0 ? '↓' : '↑'} ${amount(tx.net, true)}`),
        el(
          'span',
          'conf',
          pending ? 'Pending' : conf ? `${conf.toLocaleString('en-US')} conf.` : 'Confirmed',
        ),
        el('small', '', `${tx.id.slice(0, 10)}…${tx.id.slice(-6)}`),
        el(
          'small',
          'conf',
          tx.t === null ? `fee ${amount(tx.fee)}` : DATE.format(new Date(tx.t * 1000)),
        ),
      );
      li.append(a);
      return li;
    }),
  );
  const info = infos.get(selected);
  $('more').hidden =
    !info ||
    list.filter((t) => t.h !== null).length >= Math.min(info.chain_stats?.tx_count ?? 0, KEEP);
}

async function showSelected() {
  const address = selected;
  const info = infos.get(address);
  $('received').textContent = info ? amount(info.chain_stats?.funded_txo_sum ?? 0) : '–';
  $('sent').textContent = info ? amount(info.chain_stats?.spent_txo_sum ?? 0) : '–';
  $('count').textContent = info ? countOf(info).toLocaleString('en-US') : '–';
  history =
    /** @type {any} */ (await dash.storage.get(`txs:${address}`).catch(() => undefined)) ?? null;
  drawTxs();
  if (!info) return;
  const stale =
    !history || history.count !== countOf(info) || history.list.some((t) => t.h === null);
  if (!stale) return;
  const txs = await get(`/address/${encodeURIComponent(address)}/txs`);
  if (address !== selected) return;
  history = {
    count: countOf(info),
    list: (Array.isArray(txs) ? txs : []).map((t) => compact(t, address)),
  };
  await dash.storage.set(`txs:${address}`, history);
  drawTxs();
}

async function more() {
  const address = selected;
  const last = history?.list.filter((t) => t.h !== null).at(-1);
  if (!history || !last) return;
  $('more').disabled = true;
  try {
    const txs = await get(
      `/address/${encodeURIComponent(address)}/txs/chain/${encodeURIComponent(last.id)}`,
    );
    if (address !== selected || !history) return;
    const seen = new Set(history.list.map((t) => t.id));
    for (const tx of Array.isArray(txs) ? txs : []) {
      const c = compact(tx, address);
      if (!seen.has(c.id)) history.list.push(c);
    }
    history.list = history.list.slice(0, KEEP);
    await dash.storage.set(`txs:${address}`, history);
    drawTxs();
  } catch (err) {
    say(errorText(err), true);
  } finally {
    $('more').disabled = false;
  }
}

async function load() {
  const valid = wallets.filter((w) => ADDRESS.test(w.address));
  if (wallets.length === 0) {
    drawWallets();
    say('Add one or more Bitcoin addresses in settings', true);
    return;
  }
  if (!valid.some((w) => w.address === selected)) selected = valid[0]?.address ?? '';
  try {
    const [height, ...answers] = await Promise.all([
      get('/blocks/tip/height'),
      ...valid.map((w) => get(`/address/${encodeURIComponent(w.address)}`)),
    ]);
    tip = height;
    infos.clear();
    valid.forEach((w, i) => infos.set(w.address, answers[i]));
    $('tip').textContent = finite(tip) ? `Block ${tip.toLocaleString('en-US')}` : '';
    drawWallets();
    await showSelected();
    const bad = wallets.length - valid.length;
    const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(
      bad
        ? `${bad} address${bad === 1 ? ' is' : 'es are'} not valid — check the settings`
        : `Updated ${now}`,
      bad > 0,
    );
  } catch (err) {
    drawWallets();
    say(errorText(err), true);
  }
}

function setProps(props) {
  wallets = parseWallets(props.addresses);
  unit = props.unit === 'sats' ? 'sats' : 'BTC';
}

$('more').addEventListener('click', () => void more());
setProps(dash.props);
void dash.storage
  .get('selected')
  .catch(() => undefined)
  .then((saved) => {
    if (typeof saved === 'string') selected = saved;
    dash.refresh(900, load);
  });
dash.onProps((props) => {
  setProps(props);
  void load();
});
