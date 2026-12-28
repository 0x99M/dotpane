// Your Readwise daily review one highlight at a time, refreshed every hour, and your books by
// number of highlights (fetched when you open that tab). Favorite adds Readwise's "favorite" tag
// to a highlight, since the API has no favorite field to set.
const API = 'https://readwise.io/api/v2';
const AUTH = { authorization: 'Token {{secrets.READWISE_TOKEN}}' };
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);
const reviewSection = document.getElementById('review');
const booksSection = document.getElementById('books');
const statusEl = document.getElementById('status');
const text = document.getElementById('text');
const note = document.getElementById('note');
const source = document.getElementById('source');
const position = document.getElementById('position');
const prev = /** @type {HTMLButtonElement} */ (document.getElementById('prev'));
const next = /** @type {HTMLButtonElement} */ (document.getElementById('next'));
const favorite = /** @type {HTMLButtonElement} */ (document.getElementById('favorite'));
const bookList = document.getElementById('bookList');
const bookHighlights = document.getElementById('bookHighlights');
const bookTitle = document.getElementById('bookTitle');
const highlightList = document.getElementById('highlightList');
const message = document.getElementById('message');

/** @type {any[]} */
let review = [];
let index = 0;
let completed = false;
/** @type {any[] | null} */
let books = null;
/** @type {Set<number>} */
let favorites = new Set();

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

/** @returns {Promise<any>} */
async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, ...init });
  if (!res.ok) throw Object.assign(new Error('readwise'), { status: res.status });
  return res.status === 204 ? null : res.json();
}

function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function favButton(button, id, short = false) {
  const on = favorites.has(id);
  button.setAttribute('aria-pressed', String(on));
  button.textContent = `${on ? '★' : '☆'}${short ? '' : ' Favorite'}`;
  button.disabled = on || id == null;
}

async function markFavorite(id) {
  if (id == null || favorites.has(id)) return;
  try {
    await call(`/highlights/${encodeURIComponent(id)}/tags/`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'favorite' }),
    });
    favorites.add(id);
    await dash.storage.set('favorites', [...favorites].slice(-500));
    say('Tagged as favorite in Readwise.');
  } catch (err) {
    say(problem(err));
  }
  showReview();
  if (!bookHighlights.hidden)
    for (const b of highlightList.querySelectorAll('button'))
      favButton(b, Number(b.dataset.id), true);
}

function showReview() {
  const h = review[index];
  prev.disabled = index <= 0;
  next.disabled = index >= review.length - 1;
  position.textContent = review.length > 0 ? `${index + 1} of ${review.length}` : '';
  statusEl.textContent =
    review.length === 0
      ? ''
      : completed
        ? 'Review done today'
        : `${review.length} highlights today`;
  if (!h) {
    text.textContent = 'No daily review yet. Readwise makes one each day from your highlights.';
    note.hidden = true;
    source.textContent = '';
    favButton(favorite, null);
    return;
  }
  text.textContent = h.text || 'This highlight has no text.';
  note.textContent = h.note ? `Note: ${h.note}` : '';
  note.hidden = !h.note;
  source.textContent = [h.title, h.author].filter(Boolean).join(' · ');
  favButton(favorite, h.id);
}

async function loadReview() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('favorites');
    if (Array.isArray(saved)) favorites = new Set(saved.map(Number));
    const res = await dash.fetch(`${API}/review/`, { headers: AUTH });
    if (res.status === 404) {
      review = [];
      say('');
      return showReview();
    }
    if (!res.ok) return say(statusText(res.status));
    /** @type {any} */
    const body = await res.json();
    const before = review[index]?.id;
    review = Array.isArray(body?.highlights) ? body.highlights : [];
    completed = Boolean(body?.review_completed);
    const keep = review.findIndex((h) => h.id === before);
    index = keep >= 0 ? keep : 0;
    say('');
    showReview();
  } catch (err) {
    dash.log('Readwise call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

async function loadBooks() {
  if (books) return;
  try {
    const page = await call('/books/?page_size=200&category=books');
    books = (page?.results ?? []).sort((a, b) => (b.num_highlights ?? 0) - (a.num_highlights ?? 0));
    bookList.replaceChildren(
      ...books.map((b) => {
        const li = el('li');
        const button = el('button');
        button.type = 'button';
        const img = /** @type {HTMLImageElement} */ (el('img'));
        img.alt = '';
        if (typeof b.cover_image_url === 'string' && b.cover_image_url.startsWith('https://'))
          img.src = b.cover_image_url;
        const info = el('span', 'book');
        info.append(el('b', '', b.title ?? 'Untitled'), el('span', '', b.author ?? ''));
        button.append(img, info, el('span', 'count', `${b.num_highlights ?? 0} highlights`));
        button.addEventListener('click', () => void openBook(b));
        li.append(button);
        return li;
      }),
    );
    if (books.length === 0) say('No books in your Readwise library yet.');
  } catch (err) {
    say(problem(err));
  }
}

async function openBook(book) {
  bookTitle.textContent = [book.title, book.author].filter(Boolean).join(' · ');
  bookList.hidden = true;
  bookHighlights.hidden = false;
  highlightList.replaceChildren(el('li', '', 'Loading…'));
  try {
    const page = await call(`/highlights/?book_id=${encodeURIComponent(book.id)}&page_size=100`);
    const items = page?.results ?? [];
    highlightList.replaceChildren(
      ...items.map((h) => {
        const li = el('li');
        const button = el('button');
        button.type = 'button';
        button.dataset.id = String(h.id);
        button.setAttribute('aria-label', 'Tag as favorite');
        favButton(button, h.id, true);
        button.addEventListener('click', () => void markFavorite(h.id));
        li.append(el('span', '', h.text ?? ''), button);
        return li;
      }),
    );
  } catch (err) {
    highlightList.replaceChildren();
    say(problem(err));
  }
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    const view = tab.dataset.view;
    for (const t of tabs) t.setAttribute('aria-selected', String(t === tab));
    reviewSection.hidden = view !== 'review';
    booksSection.hidden = view !== 'books';
    if (view === 'books') void loadBooks();
  });
prev.addEventListener('click', () => {
  index = Math.max(0, index - 1);
  showReview();
});
next.addEventListener('click', () => {
  index = Math.min(review.length - 1, index + 1);
  showReview();
});
favorite.addEventListener('click', () => void markFavorite(review[index]?.id));
document.getElementById('back').addEventListener('click', () => {
  bookHighlights.hidden = true;
  bookList.hidden = false;
});

dash.refresh(3600, loadReview);
