// Counts the records in your Discogs collection and picks one at random every 30 minutes (or
// when you ask), with its cover, artist, year and format. Uses your personal access token.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.discogs.com';
const HEADERS = { authorization: 'Discogs token={{secrets.DISCOGS_TOKEN}}' };
const fmt = new Intl.NumberFormat('en');
let user = '';
let total = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  if (text) $('record').hidden = true;
}

function problem(status) {
  if (status === 401) return 'Discogs answered 401 — check the token.';
  if (status === 429) return 'Discogs asked us to slow down. Trying again later.';
  return `Discogs answered ${String(status)} — trying again later.`;
}

/** Artist names as Discogs credits them, without the "(2)" it adds to tell namesakes apart. */
function artists(list) {
  return (Array.isArray(list) ? list : [])
    .map(
      (a) =>
        `${String(a?.anv || a?.name || '').replace(/ \(\d+\)$/u, '')}${a?.join ? ` ${a.join}` : ''}`,
    )
    .join(' ')
    .replace(/\s+,/gu, ',')
    .trim();
}

async function whoAmI() {
  if (user) return 0;
  try {
    const saved = await dash.storage.get('user');
    if (typeof saved === 'string' && saved) {
      user = saved;
      return 0;
    }
  } catch {
    // ask Discogs instead
  }
  const res = await dash.fetch(`${API}/oauth/identity`, { headers: HEADERS });
  if (!res.ok) return res.status;
  /** @type {any} */
  const me = await res.json();
  user = String(me?.username ?? '');
  if (!user) return 404;
  try {
    await dash.storage.set('user', user);
  } catch {
    // asked again next time
  }
  return 0;
}

async function pick() {
  const page = 1 + Math.floor(Math.random() * total);
  const res = await dash.fetch(
    `${API}/users/${encodeURIComponent(user)}/collection/folders/0/releases?per_page=1&page=${String(page)}`,
    { headers: HEADERS },
  );
  if (!res.ok) return say(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  const info = body?.releases?.[0]?.basic_information;
  if (!info) return say('Could not read that record. Try another one.');
  const format = info.formats?.[0];
  const label = info.labels?.[0];
  $('title').textContent = String(info.title ?? 'Untitled');
  $('artist').textContent = artists(info.artists);
  $('meta').textContent = [
    Number(info.year) > 0 ? String(info.year) : '',
    format ? [format.name, ...(format.descriptions ?? []).slice(0, 2)].join(', ') : '',
    label?.name ? String(label.name).replace(/ \(\d+\)$/u, '') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const cover = String(info.cover_image || info.thumb || '');
  $('cover').hidden = !cover.startsWith('https://');
  if (cover.startsWith('https://')) $('cover').src = cover;
  $('cover').alt = `Cover of ${String(info.title ?? 'the record')}`;
  say('');
  $('record').hidden = false;
}

async function load() {
  try {
    const failed = await whoAmI();
    if (failed) return say(problem(failed));
    $('user').textContent = user;
    const res = await dash.fetch(`${API}/users/${encodeURIComponent(user)}/collection/folders`, {
      headers: HEADERS,
    });
    if (!res.ok) {
      // Another token now: find out whose it is on the next run.
      if (res.status === 403 || res.status === 404) {
        user = '';
        await dash.storage.remove('user').catch(() => undefined);
      }
      return say(problem(res.status));
    }
    /** @type {any} */
    const body = await res.json();
    const all = (body?.folders ?? []).find((f) => f?.id === 0);
    total = Number(all?.count) || 0;
    $('count').textContent = `${fmt.format(total)} ${total === 1 ? 'record' : 'records'}`;
    if (total === 0) return say('Your collection is empty. Add records on Discogs.');
    await pick();
  } catch (err) {
    say(`Could not reach Discogs (${String(err?.code ?? 'error')}).`);
  }
}

$('again').addEventListener('click', () => {
  if (total === 0) return void load();
  pick().catch((err) => say(`Could not reach Discogs (${String(err?.code ?? 'error')}).`));
});
dash.refresh(1800, load);
