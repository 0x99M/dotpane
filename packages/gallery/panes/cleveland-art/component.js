// A Cleveland Museum of Art highlight each day with its "did you know" fact, from the museum's
// keyless Open Access API (CC0). Once a day it reads 5 highlights at a place picked by the date;
// the pick is kept in dash.storage, so the hourly check usually makes no call at all.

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
const API = 'https://openaccess-api.clevelandart.org/api/artworks/';
const FIELDS =
  'id,title,creation_date,creators,culture,technique,current_location,did_you_know,url,images';

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  if (text) $('art').hidden = true;
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function seed(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function show(art) {
  $('img').src = art.image;
  $('img').alt = `${art.title}${art.artist ? ` by ${art.artist}` : ''}`;
  $('title').textContent = art.title;
  $('artist').textContent = [art.artist, art.date].filter(Boolean).join(' · ') || 'Unknown artist';
  $('fact').textContent = art.fact;
  $('fact').hidden = art.fact === '';
  $('where').textContent = art.location
    ? `On view · ${art.location}`
    : 'Cleveland Museum of Art · CC0';
  $('link').href = art.url;
  say('');
  $('art').hidden = false;
}

async function get(skip) {
  const res = await dash.fetch(
    `${API}?cc0=1&has_image=1&highlight=1&limit=5&skip=${String(skip)}&fields=${FIELDS}`,
    { cache: 3600 },
  );
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function pick(day) {
  /** @type {any} */
  let total = 240;
  try {
    total = Number(await dash.storage.get('total')) || 240;
  } catch {
    // guess
  }
  let found = await get(seed(day) % Math.max(1, total - 5));
  if (!Array.isArray(found?.data) || found.data.length === 0) found = await get(0);
  if (Number(found?.info?.total) > 0)
    await dash.storage.set('total', Number(found.info.total)).catch(() => undefined);
  const works = Array.isArray(found?.data) ? found.data : [];
  // Prefer a work with a fact; any work with an image will do.
  const withImage = works.filter((o) => String(o?.images?.web?.url ?? '').startsWith('https://'));
  const o = withImage.find((w) => w.did_you_know) ?? withImage[0];
  if (!o) return null;
  const creator = Array.isArray(o.creators) ? o.creators[0] : null;
  return {
    id: Number(o.id),
    image: String(o.images.web.url),
    title: String(o.title || 'Untitled'),
    artist:
      String(creator?.description ?? '').replace(/\s*\(.*\)\s*$/u, '') ||
      String(o.culture?.[0] ?? ''),
    date: String(o.creation_date ?? ''),
    fact: String(o.did_you_know ?? ''),
    location: String(o.current_location ?? ''),
    url: String(o.url ?? '').startsWith('https://')
      ? String(o.url)
      : 'https://www.clevelandart.org/art',
  };
}

async function load() {
  const day = today();
  try {
    /** @type {any} */
    const kept = await dash.storage.get('art').catch(() => undefined);
    if (kept?.day === day && kept.art?.image) return show(kept.art);
    const art = await pick(day);
    if (!art) return say('No open-access work found today. Trying again later.');
    show(art);
    await dash.storage.set('art', { day, art }).catch(() => undefined);
  } catch (err) {
    say(
      err?.status
        ? `The museum answered ${String(err.status)} — trying again later.`
        : `Could not reach the Cleveland Museum of Art (${String(err?.code ?? 'error')}).`,
    );
  }
}

dash.refresh(3600, load);
