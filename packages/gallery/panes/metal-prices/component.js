// Asks gold-api.com every 15 minutes for the spot prices of gold, silver, platinum and palladium
// in the chosen currency and shows each per troy ounce, gram or kilogram.
const OZ = 31.1034768; // grams in a troy ounce
const METALS = [
  ['XAU', 'Gold'],
  ['XAG', 'Silver'],
  ['XPT', 'Platinum'],
  ['XPD', 'Palladium'],
];
const UNITS = {
  'Troy ounce': { per: 1, short: 'oz', other: 'g' },
  Gram: { per: 1 / OZ, short: 'g', other: 'oz' },
  Kilogram: { per: 1000 / OZ, short: 'kg', other: 'g' },
};
const tiles = document.getElementById('tiles');
const status = document.getElementById('status');
const updated = document.getElementById('updated');

function currency() {
  return /\(([A-Z]{3})\)\s*$/u.exec(String(dash.props.currency ?? ''))?.[1] ?? 'USD';
}

function unit() {
  const name = String(dash.props.unit ?? '');
  return UNITS[name] ?? UNITS['Troy ounce'];
}

function money(value, code) {
  const digits = value >= 1000 ? 0 : 2;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: code === 'JPY' || code === 'KRW' ? 0 : digits,
      maximumFractionDigits: code === 'JPY' || code === 'KRW' ? 0 : digits,
    }).format(value);
  } catch {
    return `${value.toFixed(digits)} ${code}`;
  }
}

function ago(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (!Number.isFinite(min) || min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

/** One metal's price, or a short reason it is missing. */
async function price(symbol, code) {
  try {
    const res = await dash.fetch(`https://api.gold-api.com/price/${symbol}/${code}`, {
      cache: 300,
    });
    if (!res.ok) return { error: `gold-api.com answered ${res.status}` };
    /** @type {any} */
    const body = await res.json();
    const value = Number(body?.price);
    if (!Number.isFinite(value) || value <= 0) return { error: 'No price in the answer' };
    return { value, at: Date.parse(String(body.updatedAt ?? '')) };
  } catch (err) {
    dash.log('gold-api.com call failed:', err?.code ?? err);
    if (err?.code === 'RATE_LIMITED' || err?.code === 'QUOTA_EXCEEDED')
      return { error: 'Call limit reached; trying again later' };
    return { error: 'Could not reach gold-api.com' };
  }
}

function tile(name, quote, code, u) {
  const li = document.createElement('li');
  const label = document.createElement('span');
  label.className = 'name';
  label.textContent = name;
  const big = document.createElement('span');
  big.className = 'price';
  const small = document.createElement('span');
  small.className = 'other';
  if (quote.value === undefined) {
    big.textContent = '–';
    small.textContent = quote.error ?? '';
  } else {
    big.textContent = money(quote.value * u.per, code);
    const per = u.other === 'oz' ? 1 : 1 / OZ;
    small.textContent = `${money(quote.value * per, code)} / ${u.other}`;
  }
  li.append(label, big, small);
  return li;
}

async function load() {
  const code = currency();
  const u = unit();
  document.getElementById('unit').textContent = `${code} per ${u.short}`;
  const quotes = [];
  // One call per metal, one after another, so the source is never sent a burst.
  for (const [symbol] of METALS) quotes.push(await price(symbol, code));
  tiles.replaceChildren(...METALS.map(([, name], i) => tile(name, quotes[i], code, u)));
  const good = quotes.filter((q) => q.value !== undefined);
  if (good.length === 0) {
    status.textContent = `${quotes[0].error ?? 'No prices'}. Trying again in 15 minutes.`;
    updated.textContent = '';
    return;
  }
  status.textContent = '';
  const times = good.map((q) => q.at).filter(Number.isFinite);
  updated.textContent = times.length ? `Updated ${ago(Math.max(...times))}` : '';
}

dash.refresh(900, load);
dash.onProps(() => void load());
