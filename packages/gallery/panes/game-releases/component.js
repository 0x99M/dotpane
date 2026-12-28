// The most anticipated games coming out soon, from RAWG with your own API key: every 6 hours it
// asks for the 20 most-added games due in the chosen window and lists them by release date.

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
const PLATFORMS = { PC: 1, PlayStation: 2, Xbox: 3, iOS: 4, Nintendo: 7, Android: 8 };
const SHORT = {
  PC: 'PC',
  PlayStation: 'PS',
  Xbox: 'Xbox',
  Nintendo: 'Switch',
  iOS: 'iOS',
  Android: 'Android',
};
const WINDOWS = { '30 days': 30, '90 days': 90, '180 days': 180 };

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('list').hidden = text !== '';
}

function ymd(d) {
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Fri 21 Nov" for a RAWG date (YYYY-MM-DD, read as a local date). */
function day(released) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/u.exec(String(released ?? ''));
  if (!m) return { label: 'TBA', days: Infinity };
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const days = Math.round((d.getTime() - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return {
    label: d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }),
    days,
  };
}

function platforms(game) {
  const names = (game.parent_platforms ?? []).map((p) => String(p?.platform?.name ?? ''));
  return names
    .map((n) => SHORT[n] ?? n)
    .filter(Boolean)
    .join(' · ');
}

function row(game) {
  const li = document.createElement('li');
  const when = day(game.released);
  const date = document.createElement('span');
  date.className = when.days <= 7 ? 'date soon' : 'date';
  date.textContent = when.days === 0 ? 'Today' : when.days === 1 ? 'Tomorrow' : when.label;
  const name = document.createElement('a');
  name.className = 'name';
  name.textContent = String(game.name ?? 'Untitled');
  name.title = name.textContent;
  name.href = `https://rawg.io/games/${encodeURIComponent(String(game.slug ?? game.id ?? ''))}`;
  name.target = '_blank';
  name.rel = 'noopener noreferrer';
  const sub = document.createElement('span');
  sub.className = 'sub';
  const added = Number(game.added);
  sub.textContent = [
    platforms(game),
    Number.isFinite(added) && added > 0 ? `${added.toLocaleString()} following` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  li.append(date, name, sub);
  return li;
}

async function load() {
  const platformName = String(dash.props.platform ?? 'All platforms');
  const platform = PLATFORMS[platformName];
  const span = WINDOWS[String(dash.props.window)] ?? 90;
  const from = new Date();
  const to = new Date(from.getTime() + span * 864e5);
  $('head').textContent = `Upcoming games${platform ? ` · ${platformName}` : ''}`;
  const query = `dates=${ymd(from)},${ymd(to)}&ordering=-added&page_size=20${platform ? `&parent_platforms=${String(platform)}` : ''}`;
  try {
    const res = await dash.fetch(
      `https://api.rawg.io/api/games?key={{secrets.RAWG_KEY}}&${query}`,
      { cache: 3600 },
    );
    if (res.status === 401 || res.status === 403)
      return say(`RAWG answered ${String(res.status)} — check the API key in the pane's settings.`);
    if (!res.ok) return say(`RAWG answered ${String(res.status)} — trying again later.`);
    /** @type {any} */
    const data = await res.json();
    const games = (Array.isArray(data?.results) ? data.results : [])
      .filter((g) => g && !g.tba)
      .sort((a, b) => String(a.released).localeCompare(String(b.released)));
    $('count').textContent = `Next ${String(span)} days`;
    if (games.length === 0) return say('No releases found in this window.');
    $('list').replaceChildren(...games.map(row));
    say('');
  } catch (err) {
    say(
      err?.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your RAWG API key in the pane settings.'
        : `Could not reach RAWG (${String(err?.code ?? 'error')}).`,
    );
  }
}

dash.refresh(6 * 3600, load);
dash.onProps(load);
