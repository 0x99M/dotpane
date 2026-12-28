// A week of anime on Japanese TV from TVmaze's keyless API: every 3 hours it reads Japan's schedule
// for the next 7 days (7 calls, cached for an hour) and lays the animated series out as a
// timetable with filters, followed shows (kept in dash.storage) and a detail panel.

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
const MAX_FOLLOW = 50;
let episodes = [];
/** @type {{ id: number, name: string }[]} */
let follows = [];
let picked = null;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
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

function followed(id) {
  return follows.some((f) => f.id === Number(id));
}

/** Day key and clock time of an airing in the chosen zone. */
function slot(stamp) {
  const t = new Date(Date.parse(String(stamp)));
  if ($('zone').value === 'jst') {
    const j = new Date(t.getTime() + 9 * 3600000);
    return {
      day: j.toISOString().slice(0, 10),
      time: j.toISOString().slice(11, 16),
    };
  }
  return { day: ymd(t), time: t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) };
}

function dayLabel(key) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const diff = Math.round((date.getTime() - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const name = `${date.toLocaleDateString([], { weekday: 'short' })} ${String(date.getDate())}`;
  return diff === 0 ? `Today · ${name}` : name;
}

function filtered() {
  const genre = String($('genre').value);
  return episodes.filter(
    (ep) =>
      (!genre || (ep.show.genres ?? []).includes(genre)) &&
      (!$('new').checked || isNew(ep.show)) &&
      (!$('mine').checked || followed(ep.show.id)),
  );
}

function renderWeek() {
  const list = filtered();
  const days = new Map();
  for (const ep of list) {
    const s = slot(ep.airstamp);
    if (!days.has(s.day)) days.set(s.day, []);
    days.get(s.day).push({ ep, time: s.time });
  }
  const keys = [...days.keys()].sort().slice(0, 8);
  $('week').style.setProperty('--days', String(Math.max(1, keys.length)));
  $('week').replaceChildren(
    ...keys.map((key) => {
      const col = el('section', 'day');
      col.append(el('h3', '', dayLabel(key)));
      const ul = el('ul');
      for (const { ep, time } of days.get(key).sort((a, b) => a.time.localeCompare(b.time))) {
        const li = el('li');
        const b = el('button', `slot${followed(ep.show.id) ? ' mine' : ''}`);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(picked?.id === ep.show.id));
        const n = Number(ep.number);
        b.title = `${String(ep.show.name)}${Number.isFinite(n) && n > 0 ? `, episode ${String(n)}` : ''}`;
        const name = el('span', 'name', String(ep.show.name ?? 'Untitled'));
        if (isNew(ep.show)) name.prepend(el('span', 'new', 'New'));
        b.append(el('span', 'time', time), name);
        b.addEventListener('click', () => {
          picked = ep.show;
          renderWeek();
          renderDetail();
        });
        li.append(b);
        ul.append(li);
      }
      col.append(ul);
      return col;
    }),
  );
  const shows = new Set(list.map((ep) => ep.show.id));
  $('count').textContent =
    `${String(shows.size)} shows · ${String(list.length)} episodes · ${String(follows.length)} followed`;
  say(list.length ? '' : episodes.length ? 'No anime match these filters.' : '');
}

function renderDetail() {
  $('detail').hidden = !picked;
  if (!picked) return;
  const s = picked;
  const img = String(s.image?.medium ?? '');
  $('d-img').hidden = !img.startsWith('https://');
  if (img.startsWith('https://')) $('d-img').src = img;
  $('d-name').textContent = String(s.name ?? 'Untitled');
  const rating = Number(s.rating?.average);
  $('d-meta').textContent = [
    s.network?.name ?? s.webChannel?.name ?? '',
    (s.genres ?? []).join(', '),
    s.premiered ? `since ${String(s.premiered).slice(0, 10)}` : '',
    Number.isFinite(rating) && rating > 0 ? `★ ${rating.toFixed(1)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const mine = episodes.filter((ep) => ep.show.id === s.id);
  $('d-eps').textContent = mine.length
    ? `This week: ${mine
        .map((ep) => {
          const t = slot(ep.airstamp);
          const day = dayLabel(t.day);
          return `${day.startsWith('Today') ? 'today' : day} ${t.time}${Number(ep.number) > 0 ? ` (ep ${String(ep.number)})` : ''}`;
        })
        .join(', ')}`
    : '';
  // TVmaze summaries are simple HTML; parse it inertly and keep the text.
  const text =
    new DOMParser().parseFromString(String(s.summary ?? ''), 'text/html').body.textContent ?? '';
  $('d-summary').textContent = text.trim() || 'No summary yet.';
  $('d-link').href = String(s.url ?? '').startsWith('https://')
    ? String(s.url)
    : 'https://www.tvmaze.com/';
  const on = followed(s.id);
  $('follow').setAttribute('aria-pressed', String(on));
  $('follow').textContent = on ? '★ Following' : '☆ Follow';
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
  const seen = new Set();
  episodes = all
    .filter(
      (ep) => ep?.show && isAnime(ep.show) && Number.isFinite(Date.parse(String(ep.airstamp))),
    )
    .filter((ep) => !seen.has(ep.id) && Boolean(seen.add(ep.id)))
    .sort((a, b) => String(a.airstamp).localeCompare(String(b.airstamp)));
  const genres = [...new Set(episodes.flatMap((ep) => ep.show.genres ?? []))]
    .filter((g) => g !== 'Anime')
    .sort();
  const keep = String($('genre').value);
  const all0 = el('option', '', 'All genres');
  all0.value = '';
  $('genre').replaceChildren(
    all0,
    ...genres.map((g) => {
      const o = el('option', '', String(g));
      o.value = String(g);
      return o;
    }),
  );
  $('genre').value = genres.includes(keep) ? keep : '';
  if (picked) picked = episodes.find((ep) => ep.show.id === picked.id)?.show ?? picked;
  renderWeek();
  renderDetail();
  if (episodes.length === 0) say('No anime listed this week.');
}

$('follow').addEventListener('click', async () => {
  if (!picked) return;
  const id = Number(picked.id);
  if (followed(id)) follows = follows.filter((f) => f.id !== id);
  else if (follows.length >= MAX_FOLLOW)
    return say(`You can follow up to ${String(MAX_FOLLOW)} shows.`);
  else follows = [...follows, { id, name: String(picked.name ?? '') }];
  renderWeek();
  renderDetail();
  await dash.storage
    .set('follows', follows)
    .catch((err) => say(`Not saved (${String(err?.code ?? 'error')}).`));
});
for (const id of ['genre', 'new', 'mine', 'zone'])
  $(id).addEventListener('change', () => {
    renderWeek();
    renderDetail();
  });

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('follows');
    if (Array.isArray(saved))
      follows = saved
        .filter((f) => f && Number.isFinite(Number(f.id)))
        .map((f) => ({ id: Number(f.id), name: String(f.name ?? '') }));
  } catch {
    // nothing followed yet
  }
  dash.refresh(3 * 3600, load);
}

void start();
