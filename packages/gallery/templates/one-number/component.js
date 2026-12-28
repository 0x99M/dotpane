// Template: one number with its change. Every 5 minutes one secret-free GET (it may go straight
// from the browser, and `cache` shares the answer between users when it goes through Dotpane).
// Adapt: the URL, how the value is read from the answer, and how it is formatted.
const value = document.getElementById('value');
const change = document.getElementById('change');
const msg = document.getElementById('msg');

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

async function load() {
  msg.hidden = true;
  const coin = String(dash.props.coin ?? '')
    .trim()
    .toLowerCase();
  const currency = String(dash.props.currency ?? 'usd');
  if (!/^[a-z0-9-]{1,64}$/u.test(coin)) return show('Set a CoinGecko coin id in settings.');
  document.getElementById('label').textContent = coin;
  try {
    const res = await dash.fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${coin}&vs_currencies=${currency}&include_24hr_change=true`,
      { cache: 60 },
    );
    if (!res.ok) return show(`CoinGecko answered ${String(res.status)}.`);
    const data = /** @type {any} */ (await res.json());
    const price = Number(data?.[coin]?.[currency]);
    const pct = Number(data?.[coin]?.[`${currency}_24h_change`]);
    if (!Number.isFinite(price)) return show(`No price for “${coin}”.`);
    value.textContent = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: price < 10 ? 4 : 2,
    }).format(price);
    if (Number.isFinite(pct)) {
      change.textContent = `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(2)}% in 24 h`;
      change.dataset.tone = pct >= 0 ? 'up' : 'down';
    } else change.textContent = '';
    document.getElementById('when').textContent = new Date().toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (err) {
    show(`Could not reach CoinGecko (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
