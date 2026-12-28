// A rotating Unsplash gallery. Once an hour one call fetches a set of photos (12 random ones on a
// topic, or the latest 24 of a collection) with your Access Key as a placeholder; the slideshow
// itself runs locally. Download and Keep on screen ping Unsplash's download endpoint, as asked.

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
const API = 'https://api.unsplash.com';
const HEADERS = { authorization: 'Client-ID {{secrets.UNSPLASH_KEY}}', 'accept-version': 'v1' };
const UTM = 'utm_source=dotpane&utm_medium=referral';
const fmt = new Intl.NumberFormat('en');
let photos = [];
let index = 0;
let playing = true;
let kept = '';
let timer = 0;
const pinged = new Set();

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'Unsplash answered 401 — check the Access Key.';
  if (status === 403) return 'Unsplash says the hourly limit is reached. Trying again later.';
  if (status === 404) return 'Unsplash found nothing here. Check the topic or collection ID.';
  return `Unsplash answered ${String(status)} — trying again later.`;
}

/** Tells Unsplash a photo was downloaded or put to use (their guidelines ask for this). */
async function track(photo) {
  const url = String(photo?.links?.download_location ?? '');
  if (!url.startsWith(`${API}/photos/`) || pinged.has(photo.id)) return;
  pinged.add(photo.id);
  try {
    await dash.fetch(url, { headers: HEADERS });
  } catch (err) {
    dash.log('download ping failed:', err?.code ?? err);
  }
}

function schedule() {
  clearTimeout(timer);
  if (!playing || kept || photos.length < 2) return;
  const seconds = Math.min(3600, Math.max(5, Number(dash.props.seconds) || 30));
  timer = setTimeout(() => {
    show(index + 1);
  }, seconds * 1000);
}

function show(i) {
  if (photos.length === 0) return;
  index = (i + photos.length) % photos.length;
  const p = photos[index];
  $('photo').src = String(p.urls.regular);
  $('photo').alt = String(p.alt_description || p.description || 'An Unsplash photo');
  $('photo').style.backgroundColor = /^#[0-9a-f]{6}$/iu.test(String(p.color)) ? p.color : '';
  $('photo').hidden = false;
  $('who').textContent = String(p.user?.name || p.user?.username || 'an Unsplash photographer');
  const profile = String(p.user?.links?.html ?? '');
  if (profile.startsWith('https://unsplash.com/')) $('who').href = `${profile}?${UTM}`;
  else $('who').removeAttribute('href');
  $('site').href = `https://unsplash.com/?${UTM}`;
  $('credit').hidden = false;
  $('desc').textContent = String(p.description || p.alt_description || 'Untitled photo');
  $('meta').textContent = [
    p.location?.name ? String(p.location.name) : '',
    Number.isFinite(Number(p.likes)) ? `${fmt.format(Number(p.likes))} likes` : '',
    p.width && p.height ? `${String(p.width)} × ${String(p.height)}` : '',
    `${String(index + 1)} of ${String(photos.length)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  $('keep').setAttribute('aria-pressed', String(kept === p.id));
  for (const [n, li] of [...$('thumbs').children].entries())
    li.firstElementChild?.setAttribute('aria-current', String(n === index));
  say('');
  schedule();
}

function renderThumbs() {
  $('thumbs').replaceChildren(
    ...photos.map((p, n) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.title = `Photo by ${String(p.user?.name ?? 'Unsplash')}`;
      const img = document.createElement('img');
      img.alt = String(p.alt_description || 'Unsplash photo');
      img.src = String(p.urls.thumb);
      b.append(img);
      b.addEventListener('click', () => show(n));
      li.append(b);
      return li;
    }),
  );
}

async function load() {
  const orientation = ['landscape', 'portrait', 'squarish'].includes(String(dash.props.orientation))
    ? String(dash.props.orientation)
    : 'landscape';
  const fromCollection = dash.props.source === 'Collection';
  const collection = String(dash.props.collection ?? '').trim();
  let url;
  if (fromCollection) {
    if (!/^[\w-]{1,40}$/u.test(collection))
      return say('Add a collection ID in settings, or choose Topic.');
    url = `${API}/collections/${encodeURIComponent(collection)}/photos?per_page=24&orientation=${orientation}`;
  } else {
    const params = new URLSearchParams({ count: '12', orientation, content_filter: 'high' });
    const topic = String(dash.props.topic ?? '').trim();
    if (topic) params.set('query', topic);
    url = `${API}/photos/random?${params.toString()}`;
  }
  try {
    const res = await dash.fetch(url, { headers: HEADERS });
    if (!res.ok) return say(problem(res.status));
    /** @type {any} */
    const body = await res.json();
    const list = (Array.isArray(body) ? body : []).filter(
      (p) =>
        p?.id &&
        String(p.urls?.regular ?? '').startsWith('https://') &&
        String(p.urls?.thumb ?? '').startsWith('https://'),
    );
    if (list.length === 0) return say('Unsplash sent no photos for this choice.');
    // Keep the photo you chose to keep, if it is still there.
    const keep = kept ? photos.find((p) => p.id === kept) : null;
    photos = keep && !list.some((p) => p.id === keep.id) ? [keep, ...list] : list;
    renderThumbs();
    show(keep ? photos.findIndex((p) => p.id === keep.id) : 0);
  } catch (err) {
    say(`Could not reach Unsplash (${String(err?.code ?? 'error')}).`);
  }
}

$('prev').addEventListener('click', () => show(index - 1));
$('next').addEventListener('click', () => show(index + 1));
$('play').addEventListener('click', () => {
  playing = !playing;
  $('play').setAttribute('aria-pressed', String(playing));
  $('play').setAttribute('aria-label', playing ? 'Pause the slideshow' : 'Play the slideshow');
  $('play').textContent = playing ? '❚❚' : '▶';
  schedule();
});
$('keep').addEventListener('click', () => {
  const p = photos[index];
  if (!p) return;
  kept = kept === p.id ? '' : p.id;
  $('keep').setAttribute('aria-pressed', String(kept === p.id));
  if (kept) void track(p);
  schedule();
});
$('download').addEventListener('click', () => {
  const p = photos[index];
  const full = String(p?.urls?.full ?? '');
  if (!full.startsWith('https://images.unsplash.com/')) return;
  const a = document.createElement('a');
  a.href = `${full}${full.includes('?') ? '&' : '?'}dl=${encodeURIComponent(`${String(p.id)}.jpg`)}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.click();
  void track(p);
});

dash.refresh(3600, load);
dash.onProps(load);
