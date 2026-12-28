// A new open-access highlight from The Met each day, from its keyless collection API. Once a day
// it reads 20 highlights at a place picked by the date and shows the first public-domain one with
// an image; the pick is kept in dash.storage, so the hourly check usually makes no call at all.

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
const API = 'https://collectionapi.metmuseum.org/public/collection';

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  if (text) $('art').hidden = true;
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A steady number from the date, so everyone sees a different place in the list each day. */
function seed(day) {
  let h = 2166136261;
  for (const ch of day) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function show(art) {
  $('img').src = art.image;
  $('img').alt = `${art.title}${art.artist ? ` by ${art.artist}` : ''}`;
  $('title').textContent = art.title;
  $('artist').textContent = art.artist || art.culture || 'Unknown artist';
  $('meta').textContent = [art.date, art.medium].filter(Boolean).join(' · ');
  $('link').href = art.url;
  say('');
  $('art').hidden = false;
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function pick(day) {
  /** @type {any} */
  let total = 2000;
  try {
    total = Number(await dash.storage.get('total')) || 2000;
  } catch {
    // guess
  }
  const offset = seed(day) % Math.max(1, total - 20);
  let found = await get(
    `/v1.1/search?hasImages=true&isHighlight=true&offset=${String(offset)}&limit=20`,
  );
  if (!Array.isArray(found?.objectIDs) || found.objectIDs.length === 0)
    found = await get('/v1.1/search?hasImages=true&isHighlight=true&offset=0&limit=20');
  if (Number(found?.total) > 0)
    await dash.storage.set('total', Number(found.total)).catch(() => undefined);
  const ids = Array.isArray(found?.objectIDs) ? found.objectIDs : [];
  // Some highlights are still under copyright and come without an image: try the next one.
  for (const id of ids.slice(0, 5)) {
    const o = await get(`/v1/objects/${encodeURIComponent(String(id))}`).catch(() => null);
    if (o?.isPublicDomain && String(o.primaryImageSmall ?? '').startsWith('https://'))
      return {
        id: o.objectID,
        image: String(o.primaryImageSmall),
        title: String(o.title || 'Untitled'),
        artist: String(o.artistDisplayName ?? ''),
        culture: String(o.culture ?? ''),
        date: String(o.objectDate ?? ''),
        medium: String(o.medium ?? ''),
        url: String(
          o.objectURL || `https://www.metmuseum.org/art/collection/search/${String(o.objectID)}`,
        ),
      };
  }
  return null;
}

async function load() {
  const day = today();
  try {
    /** @type {any} */
    const kept = await dash.storage.get('art').catch(() => undefined);
    if (kept?.day === day && kept.art?.image) return show(kept.art);
    const art = await pick(day);
    if (!art) return say('No open-access artwork found today. Trying again later.');
    show(art);
    await dash.storage.set('art', { day, art }).catch(() => undefined);
  } catch (err) {
    say(
      err?.status
        ? `The Met answered ${String(err.status)} — trying again later.`
        : `Could not reach The Met (${String(err?.code ?? 'error')}).`,
    );
  }
}

dash.refresh(3600, load);
