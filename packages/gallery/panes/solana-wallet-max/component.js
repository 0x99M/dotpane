// Every 30 minutes asks the Helius Wallet API (with your key) for the balances of up to three
// Solana wallets and adds them up. The Activity view asks for one wallet's recent transactions,
// only while it is open, to keep within the free plan's credits.
const API = 'https://api.helius.xyz/v1/wallet/';
const KEY = 'api-key={{secrets.HELIUS_KEY}}';
const COLORS = ['#1a1c1f', '#c9f24d', '#3f5800', '#8a93a0', '#e3f7a8'];
const SOL_MINT = /^So1{40,}[12]?$/u;
const $ = (id) => /** @type {any} */ (document.getElementById(id));

/** @type {{ name: string, address: string }[]} */
let wallets = [];
/** @type {Map<string, { balances: any[], total: number, error: string }>} */
let data = new Map();
let picked = -1;
let view = 'holdings';
let round = 0;

const usd = (v) =>
  typeof v === 'number' && Number.isFinite(v)
    ? v.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2,
      })
    : '–';

function amount(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '–';
  const digits = v === 0 ? 0 : Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 4 : 6;
  return v.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** Token prices: cents for most, three significant digits for tiny ones. */
const unitPrice = (v) =>
  v >= 0.01 ? usd(v) : `$${v.toLocaleString('en-US', { maximumSignificantDigits: 3 })}`;

const short = (a) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

function ago(unix) {
  const min = Math.round((Date.now() / 1000 - unix) / 60);
  if (!Number.isFinite(min)) return 'pending';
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
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Helius API key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Helius took too long — trying again soon';
  return `Helius call failed (${code})`;
}

async function helius(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { cache });
  if (res.status === 401 || res.status === 403)
    throw Object.assign(new Error(`Helius answered ${res.status} — check the API key`), {
      shown: true,
    });
  if (!res.ok) throw Object.assign(new Error(`Helius answered ${res.status}`), { shown: true });
  return /** @type {any} */ (await res.json());
}

const keyOf = (t) =>
  SOL_MINT.test(String(t.mint ?? '')) || t.mint === 'SOL' ? 'SOL' : String(t.mint ?? '');

/** The holdings of the picked wallet, or of all wallets merged by mint. */
function holdings() {
  const list = picked >= 0 ? [wallets[picked]] : wallets;
  /** @type {Map<string, any>} */
  const merged = new Map();
  for (const w of list)
    for (const t of data.get(w.address)?.balances ?? []) {
      const key = keyOf(t);
      const had = merged.get(key);
      if (!had) merged.set(key, { ...t });
      else {
        had.balance = (Number(had.balance) || 0) + (Number(t.balance) || 0);
        if (typeof t.usdValue === 'number')
          had.usdValue = (typeof had.usdValue === 'number' ? had.usdValue : 0) + t.usdValue;
      }
    }
  return [...merged.values()].sort(
    (a, b) =>
      (typeof b.usdValue === 'number' ? b.usdValue : -1) -
      (typeof a.usdValue === 'number' ? a.usdValue : -1),
  );
}

function drawWallets() {
  const grand = wallets.reduce((s, w) => s + (data.get(w.address)?.total ?? 0), 0);
  $('total').textContent = usd(grand);
  const chips = [];
  if (wallets.length > 1) {
    const all = el('button');
    all.type = 'button';
    all.setAttribute('aria-pressed', String(picked < 0));
    all.append(el('b', '', 'All wallets'), el('span', '', `${wallets.length} wallets`));
    all.addEventListener('click', () => pick(-1));
    chips.push(all);
  }
  wallets.forEach((w, i) => {
    const d = data.get(w.address);
    const b = el('button');
    b.type = 'button';
    b.title = w.address;
    b.setAttribute('aria-pressed', String(picked === i || wallets.length === 1));
    const share = grand > 0 && d ? ` · ${Math.round((d.total / grand) * 100)} %` : '';
    b.append(
      el('b', '', w.name),
      el('span', '', d?.error ? d.error : d ? `${usd(d.total)}${share}` : 'Loading…'),
    );
    b.addEventListener('click', () => pick(i));
    chips.push(b);
  });
  $('wallets').replaceChildren(...chips);
}

function tokenRow(/** @type {any} */ t, total) {
  const li = el('li');
  const logo = String(t.logoUri ?? '');
  if (logo.startsWith('https://')) {
    const img = el('img');
    img.src = logo;
    img.alt = '';
    img.loading = 'lazy';
    li.append(img);
  } else li.append(el('span', 'blank'));
  const sym = String(t.symbol || t.name || short(String(t.mint ?? '')) || 'Token');
  const name = el('span', 'strong', sym);
  name.title = `${String(t.name ?? sym)} · ${String(t.mint ?? '')}`;
  const share =
    typeof t.usdValue === 'number' && total > 0
      ? `${((t.usdValue / total) * 100).toFixed(1)} %`
      : '';
  li.append(
    name,
    el('span', 'right strong', usd(t.usdValue)),
    el(
      'span',
      'meta',
      `${amount(t.balance)}${typeof t.pricePerToken === 'number' ? ` @ ${unitPrice(t.pricePerToken)}` : ' · no price'}`,
    ),
    el('span', 'meta right', share),
  );
  return li;
}

function drawHoldings() {
  const list = holdings();
  const total = list.reduce((s, t) => s + (typeof t.usdValue === 'number' ? t.usdValue : 0), 0);
  const priced = list.filter((t) => typeof t.usdValue === 'number' && t.usdValue > 0);
  const top = priced.slice(0, 4);
  const rest = total - top.reduce((s, t) => s + t.usdValue, 0);
  const parts = [
    ...top.map((t) => ({ label: String(t.symbol || 'Token'), value: t.usdValue })),
    ...(rest > 0.005 ? [{ label: 'Other', value: rest }] : []),
  ];
  $('alloc').replaceChildren(
    ...parts.map((p, i) => {
      const s = el('span');
      s.style.width = `${total > 0 ? (p.value / total) * 100 : 0}%`;
      s.style.background = p.label === 'Other' ? '#d5d9df' : COLORS[i % COLORS.length];
      return s;
    }),
  );
  $('alloc').setAttribute(
    'aria-label',
    `Allocation: ${parts.map((p) => `${p.label} ${total > 0 ? Math.round((p.value / total) * 100) : 0} %`).join(', ')}`,
  );
  $('legend').replaceChildren(
    ...parts.map((p, i) => {
      const li = el('li');
      const dot = el('i');
      dot.style.background = p.label === 'Other' ? '#d5d9df' : COLORS[i % COLORS.length];
      li.append(dot, `${p.label} ${total > 0 ? Math.round((p.value / total) * 100) : 0} %`);
      return li;
    }),
  );
  $('tokens').replaceChildren(
    ...(list.length
      ? list.slice(0, 40).map((t) => tokenRow(t, total))
      : [el('li', 'empty', 'Nothing held yet.')]),
  );
}

let activityRound = 0;

/** Asks for one wallet's latest transactions and lists them; the newest ask wins. */
async function drawActivity() {
  const mine = ++activityRound;
  const w = wallets[Math.max(0, picked)];
  if (!w) return;
  const symbols = new Map();
  for (const t of data.get(w.address)?.balances ?? [])
    symbols.set(keyOf(t), String(t.symbol || ''));
  /** @type {any} */
  let body;
  try {
    body = await helius(`${w.address}/history?${KEY}&limit=20&tokenAccounts=balanceChanged`, 600);
  } catch (err) {
    if (mine !== activityRound) return;
    const text = err.code ? dashText(err.code) : err.shown ? err.message : 'Could not read Helius';
    $('txs').replaceChildren(el('li', 'empty', text));
    say(text, true);
    return;
  }
  if (mine !== activityRound) return;
  const txs = Array.isArray(body?.data) ? body.data : [];
  const head =
    picked < 0 && wallets.length > 1
      ? [el('li', 'empty', `Activity of ${w.name}; pick a wallet above to see another.`)]
      : [];
  $('txs').replaceChildren(
    ...head,
    ...(txs.length
      ? txs.map((/** @type {any} */ tx) => {
          const changes = (Array.isArray(tx.balanceChanges) ? tx.balanceChanges : []).filter(
            (c) => typeof c.amount === 'number' && c.amount !== 0,
          );
          const main = changes.find((c) => keyOf(c) !== 'SOL') ?? changes[0];
          const li = el('li');
          const dir = main && main.amount > 0 ? 'in' : 'out';
          const icon = el('span', `blank ${main ? dir : ''}`);
          icon.setAttribute(
            'aria-label',
            main ? (dir === 'in' ? 'Received' : 'Sent') : 'Transaction',
          );
          const text = changes.length
            ? changes
                .slice(0, 2)
                .map(
                  (c) =>
                    `${c.amount > 0 ? '+' : '−'}${amount(Math.abs(c.amount))} ${symbols.get(keyOf(c)) || (keyOf(c) === 'SOL' ? 'SOL' : short(String(c.mint ?? '')))}`,
                )
                .join(', ')
            : 'No balance change';
          const meta = el('span', 'meta', ago(Number(tx.timestamp)));
          if (typeof tx.fee === 'number') meta.append(` · fee ${amount(tx.fee)} SOL`);
          if (tx.error) meta.append(' · ', el('span', 'failed', 'failed'));
          const open = el('button', '', 'Solscan ↗');
          open.type = 'button';
          const sig = String(tx.signature ?? '');
          open.addEventListener('click', () => {
            if (sig) void dash.openLink(`https://solscan.io/tx/${encodeURIComponent(sig)}`);
          });
          li.append(
            icon,
            el('span', 'strong', text),
            open,
            meta,
            el('span', 'meta right', changes.length > 2 ? `+${changes.length - 2} more` : ''),
          );
          return li;
        })
      : [el('li', 'empty', 'No transactions yet.')]),
  );
}

async function load() {
  const mine = ++round;
  if (wallets.length === 0) {
    $('total').textContent = '–';
    $('wallets').replaceChildren();
    $('tokens').replaceChildren();
    return say('Add a Solana address in the pane settings', true);
  }
  try {
    const next = new Map();
    for (const w of wallets) {
      try {
        const body = await helius(
          `${w.address}/balances?${KEY}&showNative=true&showZeroBalance=false`,
          600,
        );
        const balances = Array.isArray(body?.balances) ? body.balances : [];
        const total = balances.reduce(
          (s, t) => s + (typeof t.usdValue === 'number' ? t.usdValue : 0),
          0,
        );
        next.set(w.address, { balances, total, error: '' });
      } catch (err) {
        if (err.code) throw err;
        next.set(w.address, {
          balances: [],
          total: 0,
          error: err.shown ? err.message : 'Could not read',
        });
      }
    }
    if (mine !== round) return;
    data = next;
    drawWallets();
    drawHoldings();
    if (view === 'activity') await drawActivity();
    const failed = wallets.filter((w) => data.get(w.address)?.error);
    say(
      failed.length
        ? `${failed[0].name}: ${data.get(failed[0].address)?.error}`
        : `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · prices from Helius, hourly`,
      failed.length > 0,
    );
  } catch (err) {
    if (mine !== round) return;
    say(err.code ? dashText(err.code) : err.shown ? err.message : 'Could not read Helius', true);
  }
}

function pick(i) {
  picked = i;
  drawWallets();
  drawHoldings();
  if (view === 'activity') void drawActivity();
}

function show(next) {
  view = next;
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const name = /** @type {HTMLElement} */ (tab).dataset.view;
    tab.setAttribute('aria-selected', String(name === view));
    $(name).hidden = name !== view;
  }
  if (view === 'activity') {
    $('txs').replaceChildren(el('li', 'empty', 'Loading activity…'));
    void drawActivity();
  }
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => show(/** @type {HTMLElement} */ (tab).dataset.view));

function setProps(props) {
  const list = Array.isArray(props.wallets) ? props.wallets : [];
  wallets = list
    .map((line) => String(line).trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\s+/u);
      const address = parts.pop() ?? '';
      return {
        name:
          parts
            .join(' ')
            .replace(/[:=-]$/u, '')
            .trim() || short(address),
        address,
      };
    })
    .filter((w) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u.test(w.address))
    .slice(0, 3);
  picked = wallets.length > 1 ? -1 : 0;
}

setProps(dash.props);
dash.refresh(1800, load);
dash.onProps((props) => {
  setProps(props);
  load();
});
