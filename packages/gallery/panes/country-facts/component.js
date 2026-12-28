// A country a day (or the one in settings) from the World Bank's open data: flag, capital,
// region and the latest population, land area, GDP per capita and life expectancy.
const API = 'https://api.worldbank.org/v2/';
const LIST_KEY = 'countries';
const WEEK = 7 * 86_400_000;
const INDICATORS = [
  ['SP.POP.TOTL', 'Population'],
  ['AG.LND.TOTL.K2', 'Land area'],
  ['NY.GDP.PCAP.CD', 'GDP per person'],
  ['SP.DYN.LE00.IN', 'Life expectancy'],
];
const $ = (id) => document.getElementById(id);

function status(text) {
  $('status').hidden = !text;
  $('status').textContent = text;
}

/** @returns {Promise<string[][]>} rows of [iso2, name, capital, region, income] */
async function countries() {
  const saved = /** @type {any} */ (await dash.storage.get(LIST_KEY));
  if (saved && Array.isArray(saved.list) && saved.list.length > 0 && Date.now() - saved.at < WEEK)
    return saved.list;
  const res = await dash.fetch(`${API}country?format=json&per_page=400`, { cache: 3600 });
  if (!res.ok) throw new Error(`The World Bank answered ${res.status}`);
  const body = await res.json();
  const list = (Array.isArray(body) && Array.isArray(body[1]) ? body[1] : [])
    .filter((c) => c.region?.id !== 'NA' && /^[A-Z0-9]{2}$/u.test(c.iso2Code ?? ''))
    .map((c) => [
      c.iso2Code,
      c.name,
      c.capitalCity ?? '',
      (c.region?.value ?? '').trim(),
      c.incomeLevel?.value ?? '',
    ])
    .sort((a, b) => a[0].localeCompare(b[0]));
  if (list.length > 0) await dash.storage.set(LIST_KEY, { at: Date.now(), list });
  return list;
}

function format(id, value) {
  if (id === 'SP.POP.TOTL')
    return new Intl.NumberFormat('en', {
      notation: 'compact',
      compactDisplay: 'long',
      maximumFractionDigits: 1,
    }).format(value);
  if (id === 'AG.LND.TOTL.K2') return `${Math.round(value).toLocaleString('en')} km²`;
  if (id === 'NY.GDP.PCAP.CD') return `$${Math.round(value).toLocaleString('en')}`;
  return `${value.toFixed(1)} years`;
}

function row(label, value, year) {
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  if (year) {
    const small = document.createElement('small');
    small.textContent = ` (${year})`;
    dd.append(small);
  }
  return [dt, dd];
}

async function load() {
  const wanted = String(dash.props.country ?? '')
    .trim()
    .toUpperCase();
  try {
    const list = await countries();
    if (list.length === 0) return status('The World Bank sent no countries.');
    const day = Math.floor(Date.now() / 86_400_000);
    // Step through the list with a stride, so one day's country is far from the next one's.
    const pick = wanted ? list.find((c) => c[0] === wanted) : list[(day * 37) % list.length];
    $('title').textContent = wanted ? 'Country' : 'Country of the day';
    $('day').textContent = wanted
      ? ''
      : new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(Date.now());
    if (!pick) {
      $('name').textContent = wanted;
      $('region').textContent = '';
      $('flag').hidden = true;
      $('facts').replaceChildren();
      return status(`No country with the code "${wanted}". Use two letters, such as FR or JP.`);
    }
    const [iso2, name, capital, region, income] = pick;
    $('name').textContent = name;
    $('region').textContent = region;
    const flag = /** @type {HTMLImageElement} */ ($('flag'));
    flag.onerror = () => {
      flag.hidden = true;
    };
    flag.src = `https://flagcdn.com/w160/${iso2.toLowerCase()}.png`;
    flag.alt = `Flag of ${name}`;
    flag.hidden = false;

    const facts = [row('Capital', capital || 'None listed')];
    if (income) facts.push(row('Income group', income.replace(/ income$/u, '')));
    const ids = INDICATORS.map((i) => i[0]).join(';');
    const res = await dash.fetch(
      `${API}country/${iso2}/indicator/${ids}?source=2&format=json&mrnev=1&per_page=50`,
      { cache: 3600 },
    );
    if (!res.ok) {
      $('facts').replaceChildren(...facts.flat());
      return status(`The World Bank answered ${res.status}. Trying again later.`);
    }
    const body = await res.json();
    const rows = Array.isArray(body) && Array.isArray(body[1]) ? body[1] : [];
    for (const [id, label] of INDICATORS) {
      const r = rows.find((x) => x.indicator?.id === id && x.country?.id === iso2);
      facts.push(
        typeof r?.value === 'number' && Number.isFinite(r.value)
          ? row(label, format(id, r.value), r.date)
          : row(label, 'No data'),
      );
    }
    $('facts').replaceChildren(...facts.flat());
    status('');
  } catch (err) {
    status(`Could not reach the World Bank (${err?.code ?? err?.message ?? 'error'}).`);
    dash.log('World Bank call failed:', err?.code ?? err);
  }
}

dash.refresh(21600, load);
dash.onProps(load);
