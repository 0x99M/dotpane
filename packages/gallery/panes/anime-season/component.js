// This season's anime on Japanese TV from TVmaze's keyless API: every 6 hours it reads Japan's
// schedule for the next 7 days (7 calls, cached for an hour) and lists each animated series once,
// soonest episode first, marking shows that premiered in the last three months.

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
const NEW_DAYS = 92;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('list').hidden = text !== '';
}

function ymd(d) {
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isAnime(show) {
  return (show?.genres ?? []).includes('Anime') || show?.type === 'Animation';
}

function isNew(show) {
  const t = Date.parse(String(show?.premiered ?? ''));
  return Number.isFinite(t) && Date.now() - t < NEW_DAYS * 864e5;
}

function when(stamp) {
  const t = new Date(Date.parse(String(stamp)));
  const days = Math.round(
    (new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5,
  );
  const time = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  return `${t.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

function row(ep) {
  const show = ep.show;
  const li = document.createElement('li');
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = when(ep.airstamp);
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = String(show.name ?? 'Untitled');
  name.title = name.textContent;
  if (isNew(show)) {
    const badge = document.createElement('span');
    badge.className = 'new';
    badge.textContent = 'New';
    name.prepend(badge);
  }
  const sub = document.createElement('span');
  sub.className = 'sub';
  const n = Number(ep.number);
  sub.textContent = [
    show.network?.name ?? show.webChannel?.name ?? '',
    Number.isFinite(n) && n > 0 ? `Episode ${String(n)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  li.append(time, name, sub);
  return li;
}

async function load() {
  const now = new Date();
  const all = [];
  try {
    for (let i = 0; i < 7; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      const res = await dash.fetch(`https://api.tvmaze.com/schedule?country=JP&date=${ymd(d)}`, {
        cache: 3600,
      });
      if (!res.ok) return say(`TVmaze answered ${String(res.status)} — trying again later.`);
      /** @type {any} */
      const data = await res.json();
      if (Array.isArray(data)) all.push(...data);
    }
  } catch (err) {
    return say(`Could not reach TVmaze (${String(err?.code ?? 'error')}).`);
  }
  // One row per show: its next episode that has not finished airing.
  const next = new Map();
  for (const ep of all) {
    const t = Date.parse(String(ep?.airstamp ?? ''));
    if (!ep?.show || !isAnime(ep.show) || !Number.isFinite(t)) continue;
    if (t + (Number(ep.runtime) || 30) * 60000 < Date.now()) continue;
    const kept = next.get(ep.show.id);
    if (!kept || t < Date.parse(kept.airstamp)) next.set(ep.show.id, ep);
  }
  const onlyNew = dash.props.onlyNew === true;
  const shows = [...next.values()]
    .filter((ep) => !onlyNew || isNew(ep.show))
    .sort((a, b) => String(a.airstamp).localeCompare(String(b.airstamp)));
  const fresh = [...next.values()].filter((ep) => isNew(ep.show)).length;
  $('count').textContent = `${String(next.size)} shows · ${String(fresh)} new`;
  if (shows.length === 0)
    return say(onlyNew ? 'No new shows on this week.' : 'No anime listed this week.');
  $('list').replaceChildren(...shows.map(row));
  say('');
}

dash.refresh(6 * 3600, load);
dash.onProps(load);
