// A random Unsplash photo on your topic every 30 minutes, with your app's Access Key as a
// placeholder. The image is hotlinked from Unsplash and the photographer is credited with links
// back to their profile and to Unsplash, as Unsplash's API guidelines ask.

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
const UTM = 'utm_source=dotpane&utm_medium=referral';

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  if (text) {
    $('photo').hidden = true;
    $('credit').hidden = true;
  }
}

function problem(status) {
  if (status === 401) return 'Unsplash answered 401 — check the Access Key.';
  if (status === 403) return 'Unsplash says the hourly limit is reached. Trying again later.';
  if (status === 404) return 'Unsplash found no photo for this topic.';
  return `Unsplash answered ${String(status)} — trying again later.`;
}

async function load() {
  const topic = String(dash.props.topic ?? '').trim();
  const orientation = ['landscape', 'portrait', 'squarish'].includes(String(dash.props.orientation))
    ? String(dash.props.orientation)
    : 'landscape';
  const params = new URLSearchParams({ orientation, content_filter: 'high' });
  if (topic) params.set('query', topic);
  try {
    const res = await dash.fetch(`https://api.unsplash.com/photos/random?${params.toString()}`, {
      headers: { authorization: 'Client-ID {{secrets.UNSPLASH_KEY}}', 'accept-version': 'v1' },
    });
    if (!res.ok) return say(problem(res.status));
    /** @type {any} */
    const photo = await res.json();
    const src = String(photo?.urls?.regular ?? '');
    if (!src.startsWith('https://')) return say('Unsplash sent no photo.');
    $('photo').src = src;
    $('photo').alt = String(
      photo.alt_description || photo.description || `A photo of ${topic || 'something'}`,
    );
    $('photo').style.backgroundColor = /^#[0-9a-f]{6}$/iu.test(String(photo.color))
      ? photo.color
      : '';
    $('who').textContent = String(
      photo.user?.name || photo.user?.username || 'an Unsplash photographer',
    );
    const profile = String(photo.user?.links?.html ?? '');
    if (profile.startsWith('https://unsplash.com/')) $('who').href = `${profile}?${UTM}`;
    $('site').href = `https://unsplash.com/?${UTM}`;
    say('');
    $('photo').hidden = false;
    $('credit').hidden = false;
  } catch (err) {
    say(`Could not reach Unsplash (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
