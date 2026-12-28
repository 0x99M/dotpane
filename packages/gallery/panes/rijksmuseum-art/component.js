// A public-domain painting from the Rijksmuseum each day, from its keyless open data: once a day
// one search for paintings of a decade picked by the date, then the record of one of them (and
// the next ones if needed). The pick is kept in dash.storage until tomorrow.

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
const DATA = 'https://data.rijksmuseum.nl';
const PERIODS = {
  Any: [15, 16, 17, 18],
  '1500s': [15],
  '1600s (Golden Age)': [16],
  '1700s': [17],
  '1800s': [18],
};
const OPEN = ['publicdomain/mark', 'publicdomain/zero'];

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

/** English label of a Dublin Core term that comes as [{ @language, @value }, …] or a string. */
function english(v) {
  if (typeof v === 'string') return v;
  const list = Array.isArray(v) ? v : [v];
  const en = list.find((x) => x?.['@language'] === 'en') ?? list[0];
  return String(en?.['@value'] ?? '');
}

async function get(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

/** The record as shown, or null when it has no open image. */
function fromRecord(o) {
  const image = String(o?.relation?.['@id'] ?? '');
  const rights = String(o?.rights?.['@id'] ?? '');
  if (!image.startsWith('https://') || !OPEN.some((r) => rights.includes(r))) return null;
  const creators = [].concat(o.creator ?? []);
  const number = String(o.identifier ?? '');
  return {
    image: image.replace('/full/max/', '/full/800,/'),
    title: String(o.title || 'Zonder titel'),
    artist: creators
      .map((c) => String(c?.title ?? ''))
      .filter(Boolean)
      .join(', '),
    date: String(o.date ?? ''),
    materials: []
      .concat(o.format ?? [])
      .map((f) => english(f?.title))
      .filter(Boolean)
      .join(', '),
    number,
    url: number
      ? `https://www.rijksmuseum.nl/en/collection/${encodeURIComponent(number)}`
      : 'https://www.rijksmuseum.nl/en/collection',
  };
}

async function pick(day, centuries) {
  const s = seed(day);
  const century = centuries[s % centuries.length];
  const decade = Math.floor(s / 7) % 10;
  const found = await get(
    `${DATA}/search/collection?type=painting&imageAvailable=true&creationDate=${String(century)}${String(decade)}%3F`,
  );
  const ids = (Array.isArray(found?.orderedItems) ? found.orderedItems : [])
    .map((x) =>
      String(x?.id ?? '')
        .split('/')
        .pop(),
    )
    .filter((id) => /^\d+$/u.test(String(id)));
  if (ids.length === 0) return null;
  const start = Math.floor(s / 70) % ids.length;
  for (let i = 0; i < Math.min(4, ids.length); i++) {
    const id = ids[(start + i) % ids.length];
    const art = fromRecord(await get(`${DATA}/${String(id)}?_profile=dc`).catch(() => null));
    if (art) return art;
  }
  return null;
}

function show(art) {
  $('img').src = art.image;
  $('img').alt = `${art.title}${art.artist ? `, ${art.artist}` : ''}`;
  $('title').textContent = art.title;
  $('artist').textContent = art.artist || 'Unknown maker';
  $('meta').textContent = [art.date, art.materials].filter(Boolean).join(' · ');
  $('number').textContent = art.number
    ? `Rijksmuseum ${art.number}`
    : 'Rijksmuseum · Public domain';
  $('link').href = art.url;
  say('');
  $('art').hidden = false;
}

async function load() {
  const day = today();
  const period = String(dash.props.period) in PERIODS ? String(dash.props.period) : 'Any';
  try {
    /** @type {any} */
    const kept = await dash.storage.get('art').catch(() => undefined);
    if (kept?.day === day && kept.period === period && kept.art?.image) return show(kept.art);
    // A decade can be thin: try the next day's pick before giving up.
    const art = (await pick(day, PERIODS[period])) ?? (await pick(`${day}+`, PERIODS[period]));
    if (!art) return say('No open painting found today. Trying again later.');
    show(art);
    await dash.storage.set('art', { day, period, art }).catch(() => undefined);
  } catch (err) {
    say(
      err?.status
        ? `The Rijksmuseum answered ${String(err.status)} — trying again later.`
        : `Could not reach the Rijksmuseum (${String(err?.code ?? 'error')}).`,
    );
  }
}

dash.refresh(3600, load);
dash.onProps(load);
