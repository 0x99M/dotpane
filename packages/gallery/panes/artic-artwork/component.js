// A public-domain work from the Art Institute of Chicago each day, from its keyless API: once a
// day it reads 10 works at a place in the results picked by the date and shows the first with an
// image. The pick is kept in dash.storage, so the hourly check usually makes no call at all.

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
const API = 'https://api.artic.edu/api/v1/artworks/search';
const IIIF = 'https://www.artic.edu/iiif/2';
// Classification names the museum uses, and how many pages of 10 each kind can fill.
const KINDS = {
  Paintings: { terms: ['painting'], pages: 60 },
  Prints: {
    terms: ['etching', 'woodblock print', 'lithograph', 'engraving', 'print', 'woodcut'],
    pages: 100,
  },
  Drawings: {
    terms: ['pen and ink drawings', 'chalk', 'graphite', 'watercolor', 'drawings (visual works)'],
    pages: 100,
  },
  Photographs: { terms: ['photograph', 'albumen silver print', 'photography'], pages: 100 },
  Textiles: { terms: ['textile'], pages: 100 },
};
const FIELDS =
  'id,title,artist_display,date_display,medium_display,image_id,is_on_view,gallery_title,color,thumbnail';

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

/** The museum's HSL main colour as a CSS colour, or '' when missing. */
function hsl(c) {
  const h = Number(c?.h);
  const s = Number(c?.s);
  const l = Number(c?.l);
  return [h, s, l].every(Number.isFinite) ? `hsl(${String(h)} ${String(s)}% ${String(l)}%)` : '';
}

function show(art) {
  $('img').src = art.image;
  $('img').alt = art.alt || `${art.title}${art.artist ? ` by ${art.artist}` : ''}`;
  $('title').textContent = art.title;
  $('artist').textContent = art.artist || 'Unknown artist';
  $('meta').textContent = [art.date, art.medium].filter(Boolean).join(' · ');
  $('swatch').hidden = !art.color;
  $('swatch').style.background = art.color;
  $('where').textContent = art.gallery
    ? `On view · ${art.gallery}`
    : 'Art Institute of Chicago · CC0';
  $('link').href = `https://www.artic.edu/artworks/${String(art.id)}`;
  say('');
  $('art').hidden = false;
}

async function search(kind, page) {
  /** @type {any[]} */
  const filter = [{ term: { is_public_domain: true } }, { exists: { field: 'image_id' } }];
  const k = KINDS[kind];
  if (k) filter.push({ terms: { 'classification_title.keyword': k.terms } });
  const params = encodeURIComponent(JSON.stringify({ query: { bool: { filter } } }));
  const res = await dash.fetch(
    `${API}?params=${params}&limit=10&page=${String(page)}&fields=${FIELDS}`,
    { cache: 3600 },
  );
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function pick(day, kind) {
  // The API serves the first 1,000 results of a search: at most 100 pages of 10.
  const page = (seed(`${day}${kind}`) % (KINDS[kind]?.pages ?? 100)) + 1;
  let data = await search(kind, page);
  if (!Array.isArray(data?.data) || data.data.length === 0) data = await search(kind, 1);
  const base = String(data?.config?.iiif_url ?? '').startsWith('https://')
    ? String(data.config.iiif_url)
    : IIIF;
  const works = Array.isArray(data?.data) ? data.data : [];
  const o = works.find((w) => typeof w?.image_id === 'string' && w.image_id);
  if (!o) return null;
  return {
    id: Number(o.id),
    image: `${base}/${encodeURIComponent(String(o.image_id))}/full/843,/0/default.jpg`,
    title: String(o.title || 'Untitled'),
    artist: String(o.artist_display ?? '').split('\n')[0],
    date: String(o.date_display ?? ''),
    medium: String(o.medium_display ?? ''),
    alt: String(o.thumbnail?.alt_text ?? ''),
    color: hsl(o.color),
    gallery: o.is_on_view && o.gallery_title ? String(o.gallery_title) : '',
  };
}

async function load() {
  const day = today();
  const kind = String(dash.props.kind) in KINDS ? String(dash.props.kind) : 'Any';
  try {
    /** @type {any} */
    const kept = await dash.storage.get('art').catch(() => undefined);
    if (kept?.day === day && kept.kind === kind && kept.art?.image) return show(kept.art);
    const art = await pick(day, kind);
    if (!art) return say('No public-domain work found today. Trying again later.');
    show(art);
    await dash.storage.set('art', { day, kind, art }).catch(() => undefined);
  } catch (err) {
    say(
      err?.status
        ? `The Art Institute answered ${String(err.status)} — trying again later.`
        : `Could not reach the Art Institute (${String(err?.code ?? 'error')}).`,
    );
  }
}

dash.refresh(3600, load);
dash.onProps(load);
