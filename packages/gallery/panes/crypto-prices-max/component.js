// Every 10 minutes asks CoinGecko (your Demo API key) for the coins in settings with their
// 7-day sparkline in one call; shows a chart per coin, what your holdings are worth, and any
// price alert that has been crossed. Holdings and alerts are kept in dash.storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const input = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));
const list = $('list');
const message = $('message');
const form = $('edit');
let props = dash.props;
let coins = [];
let holdings = {};
let alerts = {};
let selected = '';
let currency = 'usd';

function coinIds(value) {
  const raw = Array.isArray(value) ? value : [];
  const ids = raw
    .map((v) => String(v).trim().toLowerCase())
    .filter((v) => /^[a-z0-9-]{1,64}$/u.test(v));
  return [...new Set(ids)].slice(0, 12);
}

function money(value) {
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : undefined;
  /** @type {Intl.NumberFormatOptions} */
  const options = { style: 'currency', currency: currency.toUpperCase() };
  if (digits === undefined) options.maximumSignificantDigits = 4;
  else Object.assign(options, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return new Intl.NumberFormat('en-US', options).format(value);
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const sign = (v) => (v >= 0 ? '+' : '−');
const percent = (v) => (finite(v) ? `${sign(v)}${Math.abs(v).toFixed(2)}%` : '–');
const tone = (el, v) => finite(v) && el.classList.add(v >= 0 ? 'up' : 'down');

/** Keeps only finite, positive numbers keyed by a coin id. */
function clean(obj, test) {
  const out = {};
  if (obj && typeof obj === 'object')
    for (const [k, v] of Object.entries(obj))
      if (/^[a-z0-9-]{1,64}$/u.test(k) && test(v)) out[k] = v;
  return out;
}

function spark(prices, name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 28');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const points = prices.filter(finite);
  if (points.length < 2) return svg;
  const min = Math.min(...points);
  const span = Math.max(...points) - min || 1;
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute(
    'points',
    points
      .map(
        (p, i) =>
          `${((i / (points.length - 1)) * 100).toFixed(2)},${(26 - ((p - min) / span) * 24).toFixed(2)}`,
      )
      .join(' '),
  );
  svg.setAttribute(
    'aria-label',
    `${name} over 7 days, from ${money(points[0])} to ${money(points.at(-1))}`,
  );
  svg.append(line);
  return svg;
}

function crossed(coin) {
  const rule = alerts[coin.id];
  const price = coin.current_price;
  if (!rule || !finite(price)) return [];
  const out = [];
  if (finite(rule.above) && price >= rule.above)
    out.push(`${coin.name} is above ${money(rule.above)}: ${money(price)}`);
  if (finite(rule.below) && price <= rule.below)
    out.push(`${coin.name} is below ${money(rule.below)}: ${money(price)}`);
  return out;
}

function render() {
  let total = 0;
  let change = 0;
  const notes = [];
  list.replaceChildren(
    ...coins.map((coin) => {
      const amount = holdings[coin.id] ?? 0;
      const price = coin.current_price;
      if (amount > 0) {
        total += amount * price;
        if (finite(coin.price_change_24h)) change += amount * coin.price_change_24h;
      }
      notes.push(...crossed(coin));
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(coin.id === selected));
      button.addEventListener('click', () => open(coin.id));
      const img = document.createElement('img');
      img.alt = '';
      if (/^https:\/\//u.test(String(coin.image))) img.src = coin.image;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = coin.name;
      const sym = document.createElement('small');
      sym.textContent = String(coin.symbol).toUpperCase();
      if (alerts[coin.id]) {
        const bell = document.createElement('span');
        bell.className = 'bell';
        bell.textContent = 'Alert';
        sym.append(bell);
      }
      name.append(sym);
      const priceCell = document.createElement('span');
      priceCell.className = 'num';
      const now = document.createElement('b');
      now.textContent = money(price);
      const day = document.createElement('span');
      day.textContent = `24h ${percent(coin.price_change_percentage_24h_in_currency)}`;
      tone(day, coin.price_change_percentage_24h_in_currency);
      const week = document.createElement('span');
      week.className = 'held';
      week.textContent = `7d ${percent(coin.price_change_percentage_7d_in_currency)}`;
      priceCell.append(now, day, week);
      const held = document.createElement('span');
      held.className = 'num';
      held.dataset.dashPrivate = '';
      const worth = document.createElement('b');
      worth.textContent = amount > 0 ? money(amount * price) : '–';
      const qty = document.createElement('span');
      qty.className = 'held';
      qty.textContent = amount > 0 ? `${amount} ${String(coin.symbol).toUpperCase()}` : 'none held';
      held.append(worth, qty);
      button.append(
        img,
        name,
        spark(coin.sparkline_in_7d?.price ?? [], coin.name),
        priceCell,
        held,
      );
      li.append(button);
      return li;
    }),
  );
  $('total').textContent = money(total);
  const before = total - change;
  const changeEl = $('totalChange');
  changeEl.className = 'small';
  changeEl.textContent =
    total > 0
      ? `${sign(change)}${money(Math.abs(change))} (${percent(before > 0 ? (change / before) * 100 : 0)}) in 24 h`
      : 'Pick a coin to add a holding.';
  if (total > 0) tone(changeEl, change);
  $('alerts').replaceChildren(
    ...notes.map((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }),
  );
}

function open(id) {
  const coin = coins.find((c) => c.id === id);
  if (!coin) return;
  selected = id;
  $('editName').textContent = coin.name;
  input('amount').value = holdings[id] ? String(holdings[id]) : '';
  input('above').value = finite(alerts[id]?.above) ? String(alerts[id].above) : '';
  input('below').value = finite(alerts[id]?.below) ? String(alerts[id].below) : '';
  form.hidden = false;
  render();
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selected) return;
  const read = (id) => {
    const n = Number(input(id).value);
    return input(id).value.trim() !== '' && Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const without = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== selected));
  const amount = read('amount');
  holdings = amount === undefined ? without(holdings) : { ...holdings, [selected]: amount };
  const rule = { above: read('above'), below: read('below') };
  const empty = rule.above === undefined && rule.below === undefined;
  alerts = empty ? without(alerts) : { ...alerts, [selected]: rule };
  form.hidden = true;
  selected = '';
  render();
  try {
    await dash.storage.set('holdings', holdings);
    await dash.storage.set('alerts', alerts);
  } catch (err) {
    dash.log('could not save:', err.code ?? err);
  }
});

$('close').addEventListener('click', () => {
  form.hidden = true;
  selected = '';
  render();
});

function say(text) {
  message.textContent = text;
  message.hidden = false;
  list.replaceChildren();
}

async function load() {
  const ids = coinIds(props.coins);
  currency = /^[a-z]{3}$/u.test(String(props.currency)) ? String(props.currency) : 'usd';
  $('currency').textContent = currency.toUpperCase();
  if (ids.length === 0) return say('Add a CoinGecko coin id, such as bitcoin, in settings.');
  try {
    const res = await dash.fetch(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${currency}&ids=${ids.join(',')}&sparkline=true&price_change_percentage=24h,7d`,
      { headers: { 'x-cg-demo-api-key': '{{secrets.COINGECKO_KEY}}' }, cache: 300 },
    );
    if (res.status === 401 || res.status === 403)
      return say(`CoinGecko answered ${res.status} — check the API key.`);
    if (res.status === 429) return say('CoinGecko rate limit reached — the pane tries again soon.');
    if (!res.ok) return say(`CoinGecko answered ${res.status}.`);
    /** @type {{ id: string, name: string, symbol: string, image: string, current_price: number, price_change_24h: number, last_updated: string, sparkline_in_7d?: { price: number[] } }[]} */
    const data = await res.json();
    coins = ids
      .map((id) => data.find((c) => c.id === id))
      .filter((c) => c && finite(c.current_price));
    if (coins.length === 0) return say('CoinGecko knows none of these coin ids.');
    message.hidden = true;
    const newest = Math.max(...coins.map((c) => Date.parse(c.last_updated) || 0));
    const min = Math.round((Date.now() - newest) / 60000);
    $('updated').textContent =
      newest > 0
        ? min < 60
          ? `Updated ${Math.max(min, 1)} min ago`
          : `Updated ${Math.round(min / 60)} h ago`
        : '';
    render();
  } catch (err) {
    say(
      err.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your CoinGecko key in settings.'
        : 'Could not reach CoinGecko — the pane tries again soon.',
    );
    dash.log('CoinGecko call failed:', err.code ?? err);
  }
}

async function start() {
  try {
    holdings = clean(await dash.storage.get('holdings'), (v) => finite(v) && v > 0);
    alerts = clean(await dash.storage.get('alerts'), (v) => v && typeof v === 'object');
  } catch (err) {
    dash.log('could not read storage:', err.code ?? err);
  }
  dash.refresh(600, load);
}

dash.onProps((next) => {
  props = next;
  load();
});
start();
