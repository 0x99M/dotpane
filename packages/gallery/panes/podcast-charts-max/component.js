// Apple Podcasts top charts for up to six countries side by side, from Apple's keyless iTunes
// feed (one call per country, hourly, cached for an hour). Selecting a show marks it in every
// column and shows its ranks, newest episode date and description.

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
const LIMIT = 25;
/** @type {{ cc: string, shows: any[], error: string }[]} */
let charts = [];
let picked = '';
let loadId = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function countries() {
  const list = Array.isArray(dash.props.countries) ? dash.props.countries : ['us'];
  const codes = list
    .map((c) => String(c).trim().toLowerCase())
    .filter((c) => /^[a-z]{2}$/u.test(c));
  return [...new Set(codes)].slice(0, 6);
}

function show(e) {
  const links = [].concat(e?.link ?? []);
  const page = links.find((l) => l?.attributes?.rel === 'alternate') ?? links[0];
  const images = [].concat(e?.['im:image'] ?? []);
  const name = String(e?.['im:name']?.label ?? 'Untitled');
  return {
    id: String(e?.id?.attributes?.['im:id'] ?? name),
    name,
    by: String(e?.['im:artist']?.label ?? ''),
    category: String(e?.category?.attributes?.label ?? ''),
    latest: String(e?.['im:releaseDate']?.attributes?.label ?? ''),
    summary: String(e?.summary?.label ?? ''),
    image: String(images.at(-1)?.label ?? ''),
    url: String(page?.attributes?.href ?? ''),
  };
}

/** How many of the loaded countries chart this show. */
function reach(id) {
  return charts.filter((c) => c.shows.some((s) => s.id === id)).length;
}

function renderCols() {
  const many = charts.filter((c) => !c.error).length;
  $('cols').style.setProperty('--n', String(Math.max(1, charts.length)));
  $('cols').replaceChildren(
    ...charts.map((c) => {
      const col = document.createElement('section');
      col.className = 'col';
      const h = document.createElement('h3');
      h.textContent = c.cc.toUpperCase();
      const ol = document.createElement('ol');
      ol.setAttribute('aria-label', `Top podcasts in ${c.cc.toUpperCase()}`);
      if (c.error) {
        const li = document.createElement('li');
        li.className = 'empty';
        li.textContent = c.error;
        ol.append(li);
      }
      for (const [i, s] of c.shows.entries()) {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.title = `${s.name}${s.by ? ` — ${s.by}` : ''}`;
        b.setAttribute('aria-pressed', String(s.id === picked));
        const rank = document.createElement('span');
        rank.className = 'rank';
        rank.textContent = String(i + 1);
        const art = document.createElement('img');
        art.alt = '';
        if (s.image.startsWith('https://')) art.src = s.image;
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = s.name;
        b.append(rank, art, name);
        const n = reach(s.id);
        if (many > 1 && n === many) {
          const dot = document.createElement('span');
          dot.className = 'all';
          dot.title = 'In every chart here';
          dot.textContent = '●';
          b.append(dot);
        }
        b.addEventListener('click', () => {
          picked = picked === s.id ? '' : s.id;
          renderCols();
          renderDetail();
        });
        li.append(b);
        ol.append(li);
      }
      col.append(h, ol);
      return col;
    }),
  );
}

function renderShared() {
  const ok = charts.filter((c) => !c.error);
  if (ok.length < 2) {
    $('shared').textContent = '';
    return;
  }
  const ids = new Set(ok.flatMap((c) => c.shows.map((s) => s.id)));
  const everywhere = [...ids].filter((id) => reach(id) === ok.length).length;
  $('shared').textContent =
    `${String(everywhere)} of ${String(ids.size)} shows chart in all ${String(ok.length)} countries (●)`;
}

function renderDetail() {
  const s = charts.flatMap((c) => c.shows).find((x) => x.id === picked);
  $('detail').hidden = !s;
  if (!s) return;
  $('d-art').hidden = !s.image.startsWith('https://');
  if (s.image.startsWith('https://')) $('d-art').src = s.image;
  $('d-name').textContent = s.name;
  $('d-meta').textContent = [s.by, s.category, s.latest ? `newest episode ${s.latest}` : '']
    .filter(Boolean)
    .join(' · ');
  $('d-ranks').textContent = charts
    .filter((c) => !c.error)
    .map((c) => {
      const i = c.shows.findIndex((x) => x.id === s.id);
      return `${c.cc.toUpperCase()} ${i >= 0 ? `#${String(i + 1)}` : '—'}`;
    })
    .join('   ');
  const text = s.summary.replace(/\s+/gu, ' ').trim();
  $('d-summary').textContent = text.length > 320 ? `${text.slice(0, 320)}…` : text;
  $('d-link').hidden = !s.url.startsWith('https://');
  if (s.url.startsWith('https://')) $('d-link').href = s.url;
}

async function chartFor(cc, genre) {
  try {
    const res = await dash.fetch(
      `https://itunes.apple.com/${cc}/rss/toppodcasts/limit=${String(LIMIT)}${genre ? `/genre=${String(genre)}` : ''}/json`,
      { cache: 3600 },
    );
    if (!res.ok)
      return {
        cc,
        shows: [],
        error:
          res.status === 400
            ? 'No chart for this country.'
            : `Apple answered ${String(res.status)}.`,
      };
    /** @type {any} */
    const data = await res.json();
    const shows = [].concat(data?.feed?.entry ?? []).map(show);
    return {
      cc,
      shows,
      error: shows.length ? '' : 'Empty right now.',
      updated: data?.feed?.updated?.label,
    };
  } catch (err) {
    return { cc, shows: [], error: `Could not reach Apple (${String(err?.code ?? 'error')}).` };
  }
}

async function load() {
  const mine = ++loadId;
  const codes = countries();
  if (codes.length === 0) {
    charts = [];
    renderCols();
    return say('Add one or more two-letter country codes in the settings, such as us or gb.');
  }
  const genre = GENRES[String($('genre').value)];
  const next = [];
  for (const cc of codes) next.push(await chartFor(cc, genre));
  if (mine !== loadId) return;
  charts = next;
  renderCols();
  renderShared();
  renderDetail();
  say(charts.every((c) => c.error) ? String(charts[0]?.error ?? '') : '');
  const at = Date.parse(String(next.find((c) => c.updated)?.updated ?? ''));
  $('updated').textContent = Number.isFinite(at)
    ? `Updated ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';
}

$('genre').replaceChildren(
  ...['All podcasts', ...Object.keys(GENRES)].map((name) => {
    const o = document.createElement('option');
    o.value = name;
    o.textContent = name;
    return o;
  }),
);
$('genre').value = String(dash.props.genre ?? 'All podcasts');
$('genre').addEventListener('change', () => void load());
dash.onProps(() => {
  $('genre').value = String(dash.props.genre ?? 'All podcasts');
  void load();
});
dash.refresh(3600, load);
