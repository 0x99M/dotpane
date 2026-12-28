// Every 30 minutes asks the Helius Wallet API (with your key) for one Solana address's balances:
// SOL and every token it holds, with US dollar values where Helius has a price (updated hourly).
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const SOL_MINT = /^So1{40,}[12]?$/u;

let address = '';

const usd = (v) =>
  typeof v === 'number' && Number.isFinite(v)
    ? v.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: v >= 1000 ? 0 : 2,
      })
    : '';

function amount(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '–';
  const digits = v === 0 ? 0 : Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 4 : 6;
  return v.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** Token prices: cents for most, three significant digits for tiny ones. */
const unitPrice = (v) =>
  v >= 0.01 ? usd(v) : `$${v.toLocaleString('en-US', { maximumSignificantDigits: 3 })}`;

const short = (a) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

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

function tokenRow(/** @type {any} */ t) {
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
  const name = el('span', 'sym', sym);
  name.title = `${String(t.name ?? sym)} · ${String(t.mint ?? '')}`;
  const price =
    typeof t.pricePerToken === 'number' ? `@ ${unitPrice(t.pricePerToken)}` : 'no price';
  li.append(
    name,
    el('span', 'usd', usd(t.usdValue) || '–'),
    el('span', 'amt', amount(t.balance)),
    el('span', 'per', price),
  );
  return li;
}

async function load() {
  const asked = address;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/u.test(asked)) {
    $('total').textContent = '–';
    $('sol').textContent = '';
    $('tokens').replaceChildren();
    return say('Put a Solana address in the pane settings', true);
  }
  try {
    const res = await dash.fetch(
      `https://api.helius.xyz/v1/wallet/${asked}/balances?api-key={{secrets.HELIUS_KEY}}&showNative=true&showZeroBalance=false`,
      { cache: 600 },
    );
    if (asked !== address) return;
    if (res.status === 401 || res.status === 403)
      return say(`Helius answered ${res.status} — check the API key`, true);
    if (!res.ok) return say(`Helius answered ${res.status} — trying again later`, true);
    /** @type {any} */
    const body = await res.json();
    const all = Array.isArray(body?.balances) ? body.balances : [];
    const total = all.reduce(
      (sum, t) => sum + (typeof t.usdValue === 'number' ? t.usdValue : 0),
      0,
    );
    $('total').textContent = usd(total) || '–';
    const sol = all.find((t) => t.symbol === 'SOL' && SOL_MINT.test(String(t.mint ?? '')));
    $('sol').textContent = sol
      ? `${amount(sol.balance)} SOL${typeof sol.usdValue === 'number' ? ` · ${usd(sol.usdValue)}` : ''}`
      : '0 SOL';
    const value = (t) => (typeof t.usdValue === 'number' ? t.usdValue : -1);
    const tokens = all.filter((t) => t !== sol).sort((a, b) => value(b) - value(a));
    $('tokens').replaceChildren(
      ...(tokens.length
        ? tokens.slice(0, 25).map(tokenRow)
        : [el('li', 'empty', 'No tokens besides SOL.')]),
    );
    const unpriced = all.filter((t) => typeof t.usdValue !== 'number').length;
    const more = body?.pagination?.hasMore ? ' · first 100 tokens' : '';
    say(
      `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${unpriced ? ` · ${unpriced} without a price` : ''}${more}`,
    );
  } catch (err) {
    if (asked !== address) return;
    say(err.code ? dashText(err.code) : 'Could not read Helius', true);
  }
}

function setProps(props) {
  address = String(props.address ?? '').trim();
  const label = String(props.label ?? '').trim();
  $('name').textContent = label || (address ? short(address) : 'Solana wallet');
}

$('open').addEventListener('click', () => {
  if (address) void dash.openLink(`https://solscan.io/account/${encodeURIComponent(address)}`);
});

setProps(dash.props);
dash.refresh(1800, load);
dash.onProps((props) => {
  setProps(props);
  load();
});
