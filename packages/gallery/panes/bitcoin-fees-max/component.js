// Every 10 minutes asks mempool.space (keyless, cached 5 minutes) for recommended fees, the
// projected next blocks and the latest mined ones, and follows one transaction until it is
// confirmed; after that its block is kept in dash.storage and only the tip height is needed.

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
let props = dash.props;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const rate = (v) =>
  !finite(v) ? '–' : v >= 10 ? String(Math.round(v)) : String(Number(v.toFixed(2)));
const int = (v) => (finite(v) ? Math.round(v).toLocaleString('en-US') : '–');

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 300 });
  if (!res.ok)
    throw Object.assign(new Error(`mempool.space answered ${res.status}`), { status: res.status });
  return res.json();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawProjected(blocks) {
  const top = blocks.slice(0, 6);
  const scale = Math.sqrt(Math.max(...top.map((b) => b.medianFee).filter(finite), 1));
  $('projected').replaceChildren(
    ...top.map((b, i) => {
      const li = el('li');
      const share = finite(b.medianFee) ? Math.sqrt(Math.max(b.medianFee, 0)) / scale : 0;
      const bar = el('div', 'bar', rate(b.medianFee));
      bar.style.height = `${Math.max(share * 70, 12).toFixed(0)}%`;
      const range =
        Array.isArray(b.feeRange) && b.feeRange.length > 0
          ? `${rate(b.feeRange[0])}–${rate(b.feeRange.at(-1))}`
          : '–';
      li.title = `Block +${i + 1}: median ${rate(b.medianFee)} sat/vB, range ${range}, ${int(b.nTx)} transactions`;
      li.append(
        bar,
        el('span', 'sub', range),
        el('span', 'sub', `${int(b.nTx)} tx`),
        el('span', 'sub', `~${(i + 1) * 10} min`),
      );
      return li;
    }),
  );
}

function drawBlocks(blocks) {
  $('blocks').replaceChildren(
    ...blocks.slice(0, 8).map((b) => {
      const li = el('li');
      li.append(
        el('b', '', int(b.height)),
        el('span', 'pool', b.extras?.pool?.name ?? 'Unknown pool'),
        el('span', '', finite(b.timestamp) ? ago(b.timestamp) : ''),
        el('span', 'meta', `${int(b.tx_count)} tx · median ${rate(b.extras?.medianFee)} sat/vB`),
      );
      return li;
    }),
  );
}

function showTx(txid, tip, status) {
  const box = $('tx');
  box.className = 'tx';
  const short = `${txid.slice(0, 8)}…${txid.slice(-8)}`;
  if (!status) {
    box.textContent = `${short}: not found on mempool.space.`;
    return;
  }
  if (!status.confirmed) {
    box.replaceChildren(
      el('b', '', 'Unconfirmed'),
      el('span', '', `${short} is waiting in the mempool.`),
    );
    return;
  }
  const confirmations = finite(tip) ? Math.max(tip - status.block_height + 1, 1) : 1;
  box.classList.add('done');
  box.replaceChildren(
    el(
      'b',
      '',
      `${confirmations.toLocaleString('en-US')} confirmation${confirmations === 1 ? '' : 's'}`,
    ),
    el(
      'span',
      '',
      `${short} in block ${int(status.block_height)}${finite(status.block_time) ? `, ${ago(status.block_time)}` : ''}.`,
    ),
  );
}

async function follow(tip) {
  const txid = String(props.txid ?? '')
    .trim()
    .toLowerCase();
  if (txid === '') {
    $('tx').className = 'tx';
    $('tx').textContent = 'Add a transaction id in settings to follow its confirmations.';
    return;
  }
  if (!/^[0-9a-f]{64}$/u.test(txid)) {
    $('tx').className = 'tx';
    $('tx').textContent = 'The transaction id in settings should be 64 hex characters.';
    return;
  }
  const key = `tx:${txid}`;
  /** @type {any} */
  let status = await dash.storage.get(key);
  if (!status?.confirmed) {
    try {
      status = await get(`/tx/${txid}/status`);
      if (status?.confirmed && finite(status.block_height)) await dash.storage.set(key, status);
    } catch (err) {
      if (err.status !== 404 && err.status !== 400) throw err;
      status = null;
    }
  }
  showTx(txid, tip, status);
}

async function load() {
  try {
    /** @type {[{ fastestFee: number, halfHourFee: number, hourFee: number, economyFee: number }, { medianFee: number, feeRange: number[], nTx: number }[], { height: number, timestamp: number, tx_count: number, extras?: { medianFee: number, pool?: { name: string } } }[]]} */
    const [fees, projected, blocks] = await Promise.all([
      get('/v1/fees/recommended'),
      get('/v1/fees/mempool-blocks'),
      get('/v1/blocks'),
    ]);
    for (const key of ['fastestFee', 'halfHourFee', 'hourFee', 'economyFee'])
      $(key).textContent = rate(fees[key]);
    const tip = blocks[0]?.height;
    $('height').textContent = finite(tip) ? `Block ${int(tip)}` : '';
    drawProjected(Array.isArray(projected) ? projected : []);
    drawBlocks(Array.isArray(blocks) ? blocks : []);
    $('message').hidden = true;
    await follow(tip);
  } catch (err) {
    $('message').textContent = err.status
      ? `${err.message} — the pane tries again soon.`
      : 'Could not reach mempool.space — the pane tries again soon.';
    $('message').hidden = false;
    dash.log('mempool.space call failed:', err.code ?? err);
  }
}

dash.refresh(600, load);
dash.onProps((next) => {
  props = next;
  load();
});
