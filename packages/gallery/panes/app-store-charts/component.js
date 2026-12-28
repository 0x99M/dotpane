// The App Store's top 25 iPhone apps in a country (free, paid or grossing) from Apple's keyless
// iTunes chart feed, checked every hour and cached for an hour.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const FEEDS = {
  'Top free': 'topfreeapplications',
  'Top paid': 'toppaidapplications',
  'Top grossing': 'topgrossingapplications',
};

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('list').hidden = text !== '';
}

/** The parts of a feed entry the pane shows, with safe fallbacks. */
function app(e) {
  const links = [].concat(e?.link ?? []);
  const page = links.find((l) => l?.attributes?.rel === 'alternate') ?? links[0];
  const images = [].concat(e?.['im:image'] ?? []);
  return {
    name: String(e?.['im:name']?.label ?? 'Untitled'),
    by: String(e?.['im:artist']?.label ?? ''),
    category: String(e?.category?.attributes?.label ?? ''),
    price: String(e?.['im:price']?.label ?? ''),
    free: Number(e?.['im:price']?.attributes?.amount) === 0,
    icon: String(images.at(-1)?.label ?? ''),
    url: String(page?.attributes?.href ?? ''),
  };
}

function row(a, i) {
  const li = document.createElement('li');
  const rank = document.createElement('span');
  rank.className = 'rank';
  rank.textContent = String(i + 1);
  const icon = document.createElement('img');
  icon.className = 'icon';
  icon.alt = '';
  if (a.icon.startsWith('https://')) icon.src = a.icon;
  const name = document.createElement(a.url.startsWith('https://') ? 'a' : 'span');
  name.className = 'name';
  name.textContent = a.name;
  name.title = a.name;
  if (name instanceof HTMLAnchorElement) {
    name.href = a.url;
    name.target = '_blank';
    name.rel = 'noopener noreferrer';
  }
  const sub = document.createElement('span');
  sub.className = 'sub';
  sub.textContent = [a.by, a.category].filter(Boolean).join(' · ');
  li.append(rank, icon, name, sub);
  if (!a.free && a.price) {
    const price = document.createElement('span');
    price.className = 'price';
    price.textContent = a.price;
    li.append(price);
  }
  return li;
}

async function load() {
  const country = String(dash.props.country ?? 'us')
    .trim()
    .toLowerCase();
  const chart = String(dash.props.chart ?? 'Top free');
  const feed = FEEDS[chart] ?? FEEDS['Top free'];
  $('head').textContent = `${chart in FEEDS ? chart : 'Top free'} apps · ${country.toUpperCase()}`;
  if (!/^[a-z]{2}$/u.test(country)) return say('Set a two-letter country code, such as us or gb.');
  try {
    const res = await dash.fetch(`https://itunes.apple.com/${country}/rss/${feed}/limit=25/json`, {
      cache: 3600,
    });
    if (!res.ok)
      return say(
        res.status === 400
          ? `The App Store has no charts for “${country}”.`
          : `Apple answered ${String(res.status)} — trying again later.`,
      );
    /** @type {any} */
    const data = await res.json();
    const entries = [].concat(data?.feed?.entry ?? []);
    if (entries.length === 0) return say('This chart is empty right now.');
    $('list').replaceChildren(...entries.map((e, i) => row(app(e), i)));
    const at = Date.parse(String(data?.feed?.updated?.label ?? ''));
    $('updated').textContent = Number.isFinite(at)
      ? `Updated ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : '';
    say('');
  } catch (err) {
    say(`Could not reach Apple (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
