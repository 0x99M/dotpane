// Asks CoinGecko every 10 minutes (with your Demo API key) for one coin's spot price, its
// 24-hour change and the day's low and high, and marks the price on that range.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => document.getElementById(id);
let props = dash.props;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

function money(value, currency) {
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : undefined;
  /** @type {Intl.NumberFormatOptions} */
  const options = { style: 'currency', currency: currency.toUpperCase() };
  if (digits === undefined) options.maximumSignificantDigits = 4;
  else Object.assign(options, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return new Intl.NumberFormat('en-US', options).format(value);
}

function say(text) {
  $('message').textContent = text;
  $('message').hidden = false;
}

async function load() {
  const coin = String(props.coin ?? '')
    .trim()
    .toLowerCase();
  const currency = /^[a-z]{3}$/u.test(String(props.currency)) ? String(props.currency) : 'usd';
  if (!/^[a-z0-9-]{1,64}$/u.test(coin))
    return say('Add a CoinGecko coin id, such as bitcoin, in settings.');
  try {
    const res = await dash.fetch(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${currency}&ids=${coin}`,
      { headers: { 'x-cg-demo-api-key': '{{secrets.COINGECKO_KEY}}' }, cache: 300 },
    );
    if (res.status === 401 || res.status === 403)
      return say(`CoinGecko answered ${res.status} — check the API key.`);
    if (res.status === 429) return say('CoinGecko rate limit reached — the pane tries again soon.');
    if (!res.ok) return say(`CoinGecko answered ${res.status}.`);
    /** @type {{ name: string, symbol: string, image: string, current_price: number, high_24h: number, low_24h: number, price_change_24h: number, price_change_percentage_24h: number, last_updated: string }[]} */
    const [data] = await res.json();
    if (!data || !finite(data.current_price)) return say(`CoinGecko does not know "${coin}".`);
    $('message').hidden = true;
    const price = data.current_price;
    $('pair').textContent =
      `${data.name} · ${String(data.symbol).toUpperCase()}/${currency.toUpperCase()}`;
    if (/^https:\/\//u.test(String(data.image))) {
      /** @type {HTMLImageElement} */ ($('logo')).src = data.image;
      $('logo').hidden = false;
    }
    $('price').textContent = money(price, currency);
    const change = $('change');
    change.className = '';
    if (finite(data.price_change_24h) && finite(data.price_change_percentage_24h)) {
      const up = data.price_change_24h >= 0;
      change.textContent = `${up ? '+' : '−'}${money(Math.abs(data.price_change_24h), currency)} (${up ? '+' : '−'}${Math.abs(data.price_change_percentage_24h).toFixed(2)}%) in 24 h`;
      change.classList.add(up ? 'up' : 'down');
    } else change.textContent = 'No 24-hour change yet';
    const { low_24h: low, high_24h: high } = data;
    if (finite(low) && finite(high) && high > low) {
      const at = Math.min(Math.max((price - low) / (high - low), 0), 1);
      $('marker').style.left = `${(at * 100).toFixed(1)}%`;
      $('low').textContent = money(low, currency);
      $('high').textContent = money(high, currency);
      $('range').setAttribute(
        'aria-label',
        `24-hour range from ${money(low, currency)} to ${money(high, currency)}; now ${Math.round(at * 100)}% of the way up`,
      );
    }
    const min = Math.round((Date.now() - (Date.parse(data.last_updated) || Date.now())) / 60000);
    $('updated').textContent =
      min < 60 ? `Updated ${Math.max(min, 1)} min ago` : `Updated ${Math.round(min / 60)} h ago`;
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
