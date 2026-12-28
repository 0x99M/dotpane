// Lists the books on your Hardcover "Currently Reading" shelf with how far along you are. One
// GraphQL query every 15 minutes, with your API token as a placeholder.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const QUERY = `query Reading {
  me {
    username
    user_books(where: {status_id: {_eq: 2}}, order_by: {updated_at: desc}) {
      id
      book { title pages image { url } contributions(limit: 2) { author { name } } }
      user_book_reads(where: {finished_at: {_is_null: true}}, order_by: {id: desc}, limit: 1) {
        progress_pages
        started_at
        edition { pages }
      }
    }
  }
}`;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'Hardcover answered 401 — check the token.';
  if (status === 403) return 'Hardcover answered 403 — the token needs read:me and read:library.';
  if (status === 429) return 'Hardcover asked us to slow down. Trying again later.';
  return `Hardcover answered ${String(status)} — trying again later.`;
}

function book(entry) {
  const b = entry?.book ?? {};
  const read = entry?.user_book_reads?.[0] ?? {};
  const pages = Number(read.edition?.pages) || Number(b.pages) || 0;
  const at = Number(read.progress_pages) || 0;
  const share = pages > 0 ? Math.min(1, at / pages) : 0;

  const li = document.createElement('li');
  const img = document.createElement('img');
  img.alt = '';
  const cover = String(b.image?.url ?? '');
  if (cover.startsWith('https://')) img.src = cover;
  else img.className = 'blank';
  const text = document.createElement('div');
  const t = document.createElement('p');
  t.className = 'title';
  t.textContent = String(b.title ?? 'Untitled');
  t.dataset.dashPrivate = '';
  const a = document.createElement('p');
  a.className = 'muted';
  a.textContent = (b.contributions ?? [])
    .map((c) => c?.author?.name)
    .filter(Boolean)
    .join(', ');
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  bar.setAttribute('aria-label', `Progress in ${String(b.title ?? 'this book')}`);
  const fill = document.createElement('span');
  fill.style.width = `${String(Math.round(share * 100))}%`;
  bar.append(fill);
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent =
    pages > 0
      ? `${String(Math.round(share * 100))}% · page ${String(at)} of ${String(pages)}`
      : at > 0
        ? `Page ${String(at)}`
        : 'Not started';
  text.append(t, a, bar, p);
  li.append(img, text);
  return li;
}

async function load() {
  try {
    const res = await dash.fetch('https://api.hardcover.app/v1/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer {{secrets.HARDCOVER_TOKEN}}',
      },
      body: JSON.stringify({ query: QUERY }),
    });
    if (!res.ok) return say(problem(res.status));
    /** @type {any} */
    const body = await res.json();
    if (Array.isArray(body?.errors) && body.errors.length > 0)
      return say(`Hardcover said: ${String(body.errors[0]?.message ?? body.errors[0])}`);
    const me = Array.isArray(body?.data?.me) ? body.data.me[0] : body?.data?.me;
    if (!me) return say('Hardcover did not say who the token belongs to.');
    $('user').textContent = String(me.username ?? 'Hardcover');
    const books = Array.isArray(me.user_books) ? me.user_books : [];
    $('count').textContent = `Currently reading · ${String(books.length)}`;
    say(books.length === 0 ? 'Nothing on your Currently Reading shelf.' : '');
    $('books').replaceChildren(...books.map(book));
  } catch (err) {
    say(`Could not reach Hardcover (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(900, load);
