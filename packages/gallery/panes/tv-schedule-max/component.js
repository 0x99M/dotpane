// A TV guide from TVmaze's keyless API: a week of channel or streaming schedules with filters, and
// the shows you follow (kept in dash.storage) with their next and last episodes and an episode
// list you can tick off. Schedules are cached for 30 minutes, followed shows checked every 3 hours.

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
const API = 'https://api.tvmaze.com';
const MAX_SHOWS = 20;
const SHOW_TTL = 3 * 3600 * 1000;

/** @type {{ id: number, name: string }[]} */
let follows = [];
/** @type {Record<string, number[]>} */
let seen = {};
/** @type {Map<number, { at: number, show: any }>} */
const details = new Map();
let schedule = [];
let view = 'guide';
let openShow = null;
let episodes = [];
let loadId = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function ymd(d) {
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function clock(stamp) {
  const t = Date.parse(String(stamp ?? ''));
  return Number.isFinite(t)
    ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '–';
}

function when(stamp) {
  const t = Date.parse(String(stamp ?? ''));
  if (!Number.isFinite(t)) return '';
  const days = Math.round(
    (new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5,
  );
  const sameYear = new Date(t).getFullYear() === new Date().getFullYear();
  const date = new Date(t).toLocaleDateString(
    [],
    sameYear
      ? { weekday: 'short', day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' },
  );
  if (days === 0) return `today ${clock(stamp)}`;
  if (days === 1) return `tomorrow ${clock(stamp)}`;
  if (days > 1) return `${date} (in ${String(days)} days)`;
  if (days === -1) return 'yesterday';
  return date;
}

function code(ep) {
  const s = Number(ep?.season);
  const n = Number(ep?.number);
  return Number.isFinite(s) && Number.isFinite(n) && n > 0
    ? `S${String(s)}E${String(n)}`
    : 'Special';
}

/** An episode title worth showing: not the show's name and not just "Episode 12". */
function named(ep) {
  const name = String(ep?.name ?? '').trim();
  return name !== '' && name !== ep?.show?.name && !/^(episode\s*)?\d+$/iu.test(name);
}

function timeNote() {
  return $('source').value === 'web' ? 'Times in your time zone' : 'Channel times';
}

async function get(path, cache = 1800) {
  const res = await dash.fetch(`${API}${path}`, { cache });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function failText(err) {
  if (err?.status === 429) return 'TVmaze is busy — trying again shortly.';
  return err?.status
    ? `TVmaze answered ${String(err.status)}.`
    : `Could not reach TVmaze (${String(err?.code ?? 'error')}).`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

async function save(key, value) {
  await dash.storage.set(key, value).catch((err) => {
    $('status').textContent = `Not saved (${String(err?.code ?? 'error')})`;
  });
}

function isFollowed(id) {
  return follows.some((f) => f.id === id);
}

async function toggleFollow(show) {
  const id = Number(show?.id);
  if (!Number.isFinite(id)) return;
  if (isFollowed(id)) follows = follows.filter((f) => f.id !== id);
  else if (follows.length >= MAX_SHOWS)
    return say(`You can follow up to ${String(MAX_SHOWS)} shows.`);
  else follows = [...follows, { id, name: String(show.name ?? 'Untitled') }];
  await save('shows', follows);
  setTabs();
  renderGuide();
  if (view === 'mine') void renderMine();
}

// ---- Schedule ----

function fillDays() {
  const d = new Date();
  const opts = [];
  for (let i = 0; i < 7; i++) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    const o = el(
      'option',
      '',
      i === 0
        ? 'Today'
        : i === 1
          ? 'Tomorrow'
          : `${day.toLocaleDateString([], { weekday: 'long' })} ${String(day.getDate())}`,
    );
    o.value = ymd(day);
    opts.push(o);
  }
  $('day').replaceChildren(...opts);
}

async function loadGuide() {
  const mine = ++loadId;
  const country =
    String(dash.props.country ?? 'US')
      .trim()
      .toUpperCase()
      .slice(0, 2) || 'US';
  const date = String($('day').value || ymd(new Date()));
  const path =
    $('source').value === 'web'
      ? `/schedule/web?date=${date}`
      : `/schedule?country=${encodeURIComponent(country)}&date=${date}`;
  $('status').textContent = `${$('source').value === 'web' ? 'Streaming' : country} · loading…`;
  $('note').textContent = timeNote();
  try {
    const data = await get(path, 1800);
    if (mine !== loadId) return;
    schedule = (Array.isArray(data) ? data : [])
      .map((ep) => ({ ...ep, show: ep.show ?? ep._embedded?.show ?? {} }))
      .sort((a, b) => String(a.airstamp).localeCompare(String(b.airstamp)));
    const genres = [...new Set(schedule.flatMap((ep) => ep.show.genres ?? []))].sort();
    const keep = String($('genre').value || '');
    $('genre').replaceChildren(
      el('option', '', 'All genres'),
      ...genres.map((g) => {
        const o = el('option', '', String(g));
        o.value = String(g);
        return o;
      }),
    );
    $('genre').firstChild.value = '';
    $('genre').value = genres.includes(keep) ? keep : '';
    $('status').textContent =
      `${$('source').value === 'web' ? 'Streaming' : country} · ${String(schedule.length)} airings`;
    renderGuide();
    if (schedule.length === 0 && view === 'guide') say('No airings listed for this day.');
  } catch (err) {
    if (mine !== loadId) return;
    schedule = [];
    renderGuide();
    $('status').textContent = '';
    say(err?.status === 404 ? `TVmaze has no schedule for “${country}”.` : failText(err));
  }
}

function renderGuide() {
  if (view !== 'guide') return;
  const genre = String($('genre').value || '');
  const text = String($('filter').value || '')
    .trim()
    .toLowerCase();
  const rows = schedule.filter(
    (ep) =>
      (!genre || (ep.show.genres ?? []).includes(genre)) &&
      (!text ||
        String(ep.show.name ?? '')
          .toLowerCase()
          .includes(text)),
  );
  const now = Date.now();
  $('list').replaceChildren(
    ...rows.slice(0, 300).map((ep) => {
      const li = el('li', 'row');
      const start = Date.parse(String(ep.airstamp ?? ''));
      if (now >= start && now < start + (Number(ep.runtime) || 30) * 60000) li.classList.add('now');
      if (isFollowed(Number(ep.show.id))) li.classList.add('mine');
      const name = el('span', 'show', String(ep.show.name ?? 'Untitled'));
      name.title = name.textContent;
      const channel = ep.show.network?.name ?? ep.show.webChannel?.name ?? '';
      const title = named(ep) ? `“${String(ep.name)}”` : '';
      const sub = el('span', 'sub', [channel, code(ep), title].filter(Boolean).join(' · '));
      const star = el('button', 'star', isFollowed(Number(ep.show.id)) ? '★' : '☆');
      star.type = 'button';
      star.setAttribute('aria-pressed', String(isFollowed(Number(ep.show.id))));
      star.setAttribute('aria-label', `Follow ${String(ep.show.name ?? 'show')}`);
      star.addEventListener('click', () => void toggleFollow(ep.show));
      // Channels: the channel's own time, as TV listings print it. Streaming: your time.
      const time =
        $('source').value === 'web' || !ep.airtime ? clock(ep.airstamp) : String(ep.airtime);
      li.append(el('span', 'time', time), name, sub, star);
      return li;
    }),
  );
  if (schedule.length) say(rows.length ? '' : 'No airings match the filters.');
}

// ---- My shows ----

async function showDetail(id, force = false) {
  const kept = details.get(id);
  if (kept && !force && Date.now() - kept.at < SHOW_TTL) return kept.show;
  const show = await get(`/shows/${String(id)}?embed[]=nextepisode&embed[]=previousepisode`, 3600);
  details.set(id, { at: Date.now(), show });
  return show;
}

async function refreshFollows() {
  let failed = null;
  for (const f of follows) {
    try {
      await showDetail(f.id);
    } catch (err) {
      failed = err;
    }
  }
  setTabs();
  if (failed) $('status').textContent = failText(failed);
}

function nextOf(id) {
  return details.get(id)?.show?._embedded?.nextepisode ?? null;
}

async function renderMine() {
  if (follows.length === 0) {
    $('shows').replaceChildren(
      el('li', 'empty', 'Follow shows with ☆ in the schedule, or search above.'),
    );
    return;
  }
  const sorted = [...follows].sort((a, b) => {
    const na = Date.parse(String(nextOf(a.id)?.airstamp ?? '')) || Infinity;
    const nb = Date.parse(String(nextOf(b.id)?.airstamp ?? '')) || Infinity;
    return na - nb || a.name.localeCompare(b.name);
  });
  $('shows').replaceChildren(
    ...sorted.map((f) => {
      const show = details.get(f.id)?.show;
      const li = el('li', 'card');
      const img = el('img', 'poster');
      img.alt = '';
      const src = String(show?.image?.medium ?? '');
      if (src.startsWith('https://')) img.src = src;
      else img.hidden = true;
      const body = el('div', 'grow');
      body.append(el('div', 'show', f.name));
      const next = show?._embedded?.nextepisode;
      const prev = show?._embedded?.previousepisode;
      const status = String(show?.status ?? '');
      body.append(
        el(
          'div',
          next ? 'next' : 'sub',
          next
            ? `Next: ${code(next)} · ${when(next.airstamp)}`
            : status === 'Ended'
              ? 'Ended'
              : show
                ? 'No next episode announced'
                : 'Loading…',
        ),
      );
      if (prev)
        body.append(
          el(
            'div',
            'sub',
            `Last: ${code(prev)} “${String(prev.name ?? '')}” · ${when(prev.airstamp)}`,
          ),
        );
      const count = (seen[String(f.id)] ?? []).length;
      if (count) body.append(el('div', 'sub', `${String(count)} episodes seen`));
      const eps = el('button', '', 'Episodes');
      eps.type = 'button';
      eps.addEventListener('click', () => void openEpisodes(f));
      const drop = el('button', 'ghost', '✕');
      drop.type = 'button';
      drop.setAttribute('aria-label', `Stop following ${f.name}`);
      drop.addEventListener('click', () => void toggleFollow(f));
      li.append(img, body, eps, drop);
      return li;
    }),
  );
}

async function searchShows(e) {
  e.preventDefault();
  const q = String($('q').value).trim();
  if (!q) {
    $('found').hidden = true;
    return;
  }
  try {
    const data = await get(`/search/shows?q=${encodeURIComponent(q)}`, 3600);
    const hits = (Array.isArray(data) ? data : [])
      .map((h) => h.show)
      .filter(Boolean)
      .slice(0, 8);
    $('found').hidden = false;
    $('found').replaceChildren(
      ...(hits.length
        ? hits.map((s) => {
            const li = el('li', 'row');
            const year = String(s.premiered ?? '').slice(0, 4);
            li.append(
              el('span', 'show', String(s.name ?? 'Untitled')),
              el(
                'span',
                'sub',
                [year, s.network?.name ?? s.webChannel?.name ?? '', s.status ?? '']
                  .filter(Boolean)
                  .join(' · '),
              ),
            );
            const b = el('button', '', isFollowed(Number(s.id)) ? 'Following' : 'Follow');
            b.type = 'button';
            b.addEventListener('click', async () => {
              await toggleFollow(s);
              b.textContent = isFollowed(Number(s.id)) ? 'Following' : 'Follow';
              if (isFollowed(Number(s.id))) {
                await showDetail(Number(s.id)).catch(() => null);
                void renderMine();
              }
            });
            li.append(b);
            return li;
          })
        : [el('li', 'empty', `No show called “${q}”.`)]),
    );
  } catch (err) {
    say(failText(err));
  }
}

// ---- Episodes ----

async function openEpisodes(f) {
  openShow = f;
  setView('episodes');
  $('ep-title').textContent = f.name;
  $('eps').replaceChildren(el('li', 'empty', 'Loading…'));
  try {
    const data = await get(`/shows/${String(f.id)}/episodes`, 3600);
    episodes = Array.isArray(data) ? data : [];
    const seasons = [...new Set(episodes.map((ep) => Number(ep.season)).filter(Number.isFinite))];
    $('season').replaceChildren(
      ...seasons.map((s) => {
        const o = el('option', '', `Season ${String(s)}`);
        o.value = String(s);
        return o;
      }),
    );
    // Open the first season with an unseen aired episode.
    const done = new Set(seen[String(f.id)] ?? []);
    const first = episodes.find(
      (ep) => !done.has(Number(ep.id)) && Date.parse(String(ep.airstamp)) < Date.now(),
    );
    if (first) $('season').value = String(first.season);
    renderEpisodes();
  } catch (err) {
    $('eps').replaceChildren(el('li', 'empty', failText(err)));
  }
}

function renderEpisodes() {
  if (!openShow) return;
  const key = String(openShow.id);
  const done = new Set(seen[key] ?? []);
  const season = Number($('season').value);
  const list = episodes.filter((ep) => Number(ep.season) === season);
  const aired = episodes.filter((ep) => Date.parse(String(ep.airstamp)) < Date.now());
  $('ep-progress').textContent =
    `${String(aired.filter((ep) => done.has(Number(ep.id))).length)} of ${String(aired.length)} aired episodes seen`;
  $('eps').replaceChildren(
    ...list.map((ep) => {
      const li = el('li', 'ep');
      const label = el('label');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = done.has(Number(ep.id));
      box.addEventListener('change', async () => {
        const set = new Set(seen[key] ?? []);
        if (box.checked) set.add(Number(ep.id));
        else set.delete(Number(ep.id));
        seen = { ...seen, [key]: [...set] };
        renderEpisodes();
        await save('seen', seen);
      });
      const aired = Date.parse(String(ep.airstamp)) < Date.now();
      label.append(
        box,
        el('span', 'num', `${String(ep.number ?? '·')}.`),
        el('span', 'show', String(ep.name ?? 'Untitled')),
        el(
          'span',
          aired ? 'sub' : 'next',
          aired ? String(ep.airdate ?? '') : when(ep.airstamp) || 'TBA',
        ),
      );
      li.append(label);
      return li;
    }),
  );
}

// ---- Views ----

function setTabs() {
  $('tab-mine').textContent = `My shows · ${String(follows.length)}`;
}

function setView(name) {
  view = name;
  for (const v of ['guide', 'mine', 'episodes']) $(v).hidden = v !== name;
  $('tab-guide').setAttribute('aria-pressed', String(name === 'guide'));
  $('tab-mine').setAttribute('aria-pressed', String(name !== 'guide'));
  $('note').textContent = name === 'guide' ? timeNote() : 'Followed shows checked every 3 hours';
  say('');
  if (name === 'guide') renderGuide();
  if (name === 'mine') void renderMine();
}

async function tick() {
  await loadGuide();
  await refreshFollows();
  if (view === 'mine') await renderMine();
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('shows');
    if (Array.isArray(saved))
      follows = saved
        .filter((f) => f && Number.isFinite(Number(f.id)))
        .map((f) => ({ id: Number(f.id), name: String(f.name ?? 'Untitled') }))
        .slice(0, MAX_SHOWS);
    /** @type {any} */
    const s = await dash.storage.get('seen');
    if (s && typeof s === 'object') seen = s;
  } catch {
    // nothing saved yet
  }
  setTabs();
  dash.refresh(1800, tick);
}

fillDays();
$('tab-guide').addEventListener('click', () => setView('guide'));
$('tab-mine').addEventListener('click', () => setView('mine'));
$('back').addEventListener('click', () => setView('mine'));
$('day').addEventListener('change', () => void loadGuide());
$('source').addEventListener('change', () => void loadGuide());
$('genre').addEventListener('change', renderGuide);
$('filter').addEventListener('input', renderGuide);
$('search').addEventListener('submit', (e) => void searchShows(e));
$('season').addEventListener('change', renderEpisodes);
dash.onProps(() => void loadGuide());
void start();
