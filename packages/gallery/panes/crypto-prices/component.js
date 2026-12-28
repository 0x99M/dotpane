// Asks CoinGecko every 10 minutes for the price and 24-hour change of the coins in settings,
// with your Demo API key, and lists them.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const message = document.getElementById('message');
const updated = document.getElementById('updated');
let props = dash.props;

/** Coin ids are lower-case words with hyphens, such as "bitcoin" or "shiba-inu". */
function coinIds(value) {
  const raw = Array.isArray(value) ? value : [];
  const ids = raw
    .map((v) => String(v).trim().toLowerCase())
    .filter((v) => /^[a-z0-9-]{1,64}$/u.test(v));
  return [...new Set(ids)].slice(0, 10);
}

function money(value, currency) {
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : undefined;
  /** @type {Intl.NumberFormatOptions} */
  const options = { style: 'currency', currency: currency.toUpperCase() };
  if (digits === undefined) options.maximumSignificantDigits = 4;
  else Object.assign(options, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return new Intl.NumberFormat('en-US', options).format(value);
}

function percent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '–';
  return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`;
}

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function say(text) {
  message.textContent = text;
  message.hidden = false;
  list.replaceChildren();
}

async function load() {
  const ids = coinIds(props.coins);
  const currency = /^[a-z]{3,4}$/u.test(String(props.currency)) ? String(props.currency) : 'usd';
  document.getElementById('currency').textContent = currency.toUpperCase();
  if (ids.length === 0) return say('Add a CoinGecko coin id, such as bitcoin, in settings.');
  try {
    const res = await dash.fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=${currency}&include_24hr_change=true&include_last_updated_at=true`,
      { headers: { 'x-cg-demo-api-key': '{{secrets.COINGECKO_KEY}}' }, cache: 300 },
    );
    if (res.status === 401 || res.status === 403)
      return say(`CoinGecko answered ${res.status} — check the API key.`);
    if (res.status === 429) return say('CoinGecko rate limit reached — the pane tries again soon.');
    if (!res.ok) return say(`CoinGecko answered ${res.status}.`);

    /** @type {Record<string, Record<string, number>>} */
    const data = await res.json();
    let newest = 0;
    const rows = ids.flatMap((id) => {
      const coin = data[id];
      const price = coin?.[currency];
      if (typeof price !== 'number') return [];
      newest = Math.max(newest, Number(coin.last_updated_at) || 0);
      const change = coin[`${currency}_24h_change`];
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="name"></span><span class="price"></span><span class="change"></span>';
      const [name, value, delta] = li.children;
      name.textContent = id.replace(/-/gu, ' ').replace(/^./u, (c) => c.toUpperCase());
      value.textContent = money(price, currency);
      delta.textContent = percent(change);
      if (typeof change === 'number') delta.classList.add(change >= 0 ? 'up' : 'down');
      return [li];
    });
    if (rows.length === 0) return say('CoinGecko knows none of these coin ids.');
    message.hidden = true;
    list.replaceChildren(...rows);
    updated.textContent = newest > 0 ? `Updated ${ago(newest)}` : '';
  } catch (err) {
    say(
      err.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your CoinGecko key in settings.'
        : 'Could not reach CoinGecko — the pane tries again soon.',
    );
    dash.log('CoinGecko call failed:', err.code ?? err);
  }
}

dash.refresh(600, load);
dash.onProps((next) => {
  props = next;
  load();
});
