// Shows one random highlight from your Readwise library and keeps it for the day in dash.storage.
// It checks the date every hour and only calls Readwise (three calls) when the day changes.
const API = 'https://readwise.io/api/v2';
const AUTH = { authorization: 'Token {{secrets.READWISE_TOKEN}}' };
const text = document.getElementById('text');
const note = document.getElementById('note');
const cover = /** @type {HTMLImageElement} */ (document.getElementById('cover'));
const source = document.getElementById('source');
const another = /** @type {HTMLButtonElement} */ (document.getElementById('another'));
const message = document.getElementById('message');

function say(value) {
  message.textContent = value;
  message.hidden = value === '';
}

function statusText(status) {
  if (status === 401 || status === 403)
    return `Readwise answered ${status}; check the access token.`;
  if (status === 429) return 'Readwise asks to slow down; trying again later.';
  return `Readwise answered ${status}.`;
}

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Readwise access token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Readwise did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Readwise (${code}).`
    : 'Readwise sent an answer the pane could not read.';
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('readwise'), { status: res.status });
  return res.json();
}

function show(h) {
  text.textContent = h.text || 'This highlight has no text.';
  note.textContent = h.note ? `Note: ${h.note}` : '';
  note.hidden = !h.note;
  source.textContent = [h.title, h.author].filter(Boolean).join(' · ');
  const url = typeof h.cover === 'string' && h.cover.startsWith('https://') ? h.cover : '';
  cover.hidden = url === '';
  if (url !== '') cover.src = url;
}

/** A random highlight: count them, fetch one page of one, then its book. */
async function draw() {
  const first = await get('/highlights/?page_size=1');
  const count = Number(first.count) || 0;
  if (count === 0) return null;
  const page = 1 + Math.floor(Math.random() * count);
  const pick = page === 1 ? first : await get(`/highlights/?page_size=1&page=${page}`);
  const h = pick.results?.[0];
  if (!h) return null;
  let book = null;
  if (h.book_id != null)
    book = await get(`/books/${encodeURIComponent(h.book_id)}/`).catch(() => null);
  return {
    id: h.id,
    text: String(h.text ?? ''),
    note: String(h.note ?? ''),
    title: String(book?.title ?? ''),
    author: String(book?.author ?? ''),
    cover: String(book?.cover_image_url ?? ''),
  };
}

async function load(fresh = false) {
  try {
    /** @type {any} */
    const stored = await dash.storage.get('daily');
    if (!fresh && stored?.day === today() && stored.highlight) return show(stored.highlight);
    another.disabled = true;
    const highlight = await draw();
    if (!highlight) {
      text.textContent = '';
      say('Your Readwise library has no highlights yet.');
      return;
    }
    await dash.storage.set('daily', { day: today(), highlight });
    say('');
    show(highlight);
  } catch (err) {
    dash.log('Readwise call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  } finally {
    another.disabled = false;
  }
}

another.addEventListener('click', () => void load(true));
dash.refresh(3600, () => load());
