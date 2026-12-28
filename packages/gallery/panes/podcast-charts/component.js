// The 25 most popular shows on Apple Podcasts in a country, overall or in one genre, from
// Apple's keyless iTunes chart feed, checked every hour and cached for an hour.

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
const GENRES = {
  Arts: 1301,
  Business: 1321,
  Comedy: 1303,
  Education: 1304,
  Fiction: 1483,
  Government: 1511,
  'Health & Fitness': 1512,
  History: 1487,
  'Kids & Family': 1305,
  Leisure: 1502,
  Music: 1310,
  News: 1489,
  'Religion & Spirituality': 1314,
  Science: 1533,
  'Society & Culture': 1324,
  Sports: 1545,
  Technology: 1318,
  'True Crime': 1488,
  'TV & Film': 1309,
};

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('list').hidden = text !== '';
}

function show(e) {
  const links = [].concat(e?.link ?? []);
  const page = links.find((l) => l?.attributes?.rel === 'alternate') ?? links[0];
  const images = [].concat(e?.['im:image'] ?? []);
  return {
    name: String(e?.['im:name']?.label ?? 'Untitled'),
    by: String(e?.['im:artist']?.label ?? ''),
    category: String(e?.category?.attributes?.label ?? ''),
    latest: String(e?.['im:releaseDate']?.label ?? ''),
    image: String(images.at(-1)?.label ?? ''),
    url: String(page?.attributes?.href ?? ''),
  };
}

/** "today", "3 days ago": how fresh the newest episode is. */
function fresh(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const days = Math.floor((Date.now() - t) / 864e5);
  if (days <= 0) return 'new today';
  return days === 1 ? 'new yesterday' : days < 14 ? `new ${String(days)} days ago` : '';
}

function row(p, i) {
  const li = document.createElement('li');
  const rank = document.createElement('span');
  rank.className = 'rank';
  rank.textContent = String(i + 1);
  const art = document.createElement('img');
  art.className = 'icon';
  art.alt = '';
  if (p.image.startsWith('https://')) art.src = p.image;
  const name = document.createElement(p.url.startsWith('https://') ? 'a' : 'span');
  name.className = 'name';
  name.textContent = p.name;
  name.title = p.name;
  if (name instanceof HTMLAnchorElement) {
    name.href = p.url;
    name.target = '_blank';
    name.rel = 'noopener noreferrer';
  }
  const sub = document.createElement('span');
  sub.className = 'sub';
  sub.textContent = [p.by, p.category, fresh(p.latest)].filter(Boolean).join(' · ');
  li.append(rank, art, name, sub);
  return li;
}

async function load() {
  const country = String(dash.props.country ?? 'us')
    .trim()
    .toLowerCase();
  const genreName = String(dash.props.genre ?? 'All podcasts');
  const genre = GENRES[genreName];
  $('head').textContent = `${genre ? genreName : 'Top podcasts'} · ${country.toUpperCase()}`;
  if (!/^[a-z]{2}$/u.test(country)) return say('Set a two-letter country code, such as us or gb.');
  try {
    const res = await dash.fetch(
      `https://itunes.apple.com/${country}/rss/toppodcasts/limit=25${genre ? `/genre=${String(genre)}` : ''}/json`,
      { cache: 3600 },
    );
    if (!res.ok)
      return say(
        res.status === 400
          ? `Apple Podcasts has no charts for “${country}”.`
          : `Apple answered ${String(res.status)} — trying again later.`,
      );
    /** @type {any} */
    const data = await res.json();
    const entries = [].concat(data?.feed?.entry ?? []);
    if (entries.length === 0) return say('This chart is empty right now.');
    $('list').replaceChildren(...entries.map((e, i) => row(show(e), i)));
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
