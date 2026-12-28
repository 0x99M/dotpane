// Your Hardcover reading desk: books in progress with a page box to log progress (and a two-step
// "Finished"), your reading goal against the pace needed, shelf counts and the next books. One
// GraphQL query every 15 minutes; progress and finishing are mutations on the same token.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const URL_ = 'https://api.hardcover.app/v1/graphql';
const DAY = 86400000;
const SHELVES = [
  [1, 'Want to read'],
  [2, 'Reading'],
  [3, 'Read'],
  [4, 'Paused'],
  [5, 'Did not finish'],
];
const QUERY = `query Desk {
  me {
    username
    goals(where: {archived: {_eq: false}}, order_by: {end_date: asc}, limit: 5) {
      id goal progress metric start_date end_date description state
    }
    reading: user_books(where: {status_id: {_eq: 2}}, order_by: {updated_at: desc}) {
      id
      book { title pages image { url } contributions(limit: 2) { author { name } } }
      user_book_reads(where: {finished_at: {_is_null: true}}, order_by: {id: desc}, limit: 1) {
        id progress_pages started_at edition { pages }
      }
    }
    next: user_books(where: {status_id: {_eq: 1}}, order_by: {date_added: desc}, limit: 5) {
      id book { title contributions(limit: 1) { author { name } } }
    }
    shelves: user_books { status_id }
  }
}`;
const fmt = new Intl.NumberFormat('en');

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'Hardcover answered 401 — check the token.';
  if (status === 403) return 'Hardcover answered 403 — the token is missing a scope.';
  if (status === 429) return 'Hardcover asked us to slow down. Trying again later.';
  return `Hardcover answered ${String(status)} — trying again later.`;
}

/** One GraphQL request. Resolves to data, or throws with a message for the pane. */
async function gql(query, variables) {
  const res = await dash.fetch(URL_, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer {{secrets.HARDCOVER_TOKEN}}',
    },
    body: JSON.stringify(variables ? { query, variables } : { query }),
  });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  if (Array.isArray(body?.errors) && body.errors.length > 0)
    throw new Error(`Hardcover said: ${String(body.errors[0]?.message ?? body.errors[0])}`);
  return body?.data ?? {};
}

const authors = (b) =>
  (b?.contributions ?? [])
    .map((c) => c?.author?.name)
    .filter(Boolean)
    .join(', ');

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function bookRow(entry) {
  const b = entry?.book ?? {};
  const read = entry?.user_book_reads?.[0] ?? null;
  const pages = Number(read?.edition?.pages) || Number(b.pages) || 0;
  const at = Number(read?.progress_pages) || 0;
  const share = pages > 0 ? Math.min(1, at / pages) : 0;
  const li = el('li');
  const img = /** @type {HTMLImageElement} */ (el('img'));
  img.alt = '';
  const cover = String(b.image?.url ?? '');
  if (cover.startsWith('https://')) img.src = cover;
  const text = el('div', 'text');
  const bar = el('div', 'bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  bar.setAttribute('aria-label', `Progress in ${String(b.title ?? 'this book')}`);
  const fill = el('span');
  fill.style.width = `${String(Math.round(share * 100))}%`;
  bar.append(fill);
  const status = el(
    'p',
    'small',
    pages > 0
      ? `${String(Math.round(share * 100))}% · page ${String(at)} of ${String(pages)}`
      : `Page ${String(at)}`,
  );

  const form = /** @type {HTMLFormElement} */ (el('form', 'log'));
  const label = el('label', 'small', 'Page');
  const input = /** @type {HTMLInputElement} */ (el('input'));
  input.type = 'number';
  input.min = '0';
  if (pages > 0) input.max = String(pages);
  input.value = String(at);
  input.setAttribute('aria-label', `Page you are on in ${String(b.title ?? 'this book')}`);
  label.append(input);
  const save = /** @type {HTMLButtonElement} */ (el('button', 'save', 'Save'));
  save.type = 'submit';
  const done = /** @type {HTMLButtonElement} */ (el('button', 'done', 'Finished'));
  done.type = 'button';
  form.append(label, save, done);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const n = Math.round(Number(input.value));
    if (!read?.id || !Number.isFinite(n) || n < 0)
      return void (status.textContent = 'Enter a page number.');
    save.disabled = true;
    status.textContent = 'Saving…';
    gql(
      'mutation Progress($id: Int!, $p: Int!) { update_user_book_read(id: $id, object: {progress_pages: $p}) { error user_book_read { id progress_pages } } }',
      { id: Number(read.id), p: n },
    )
      .then((d) => {
        const err = d?.update_user_book_read?.error;
        if (err) throw new Error(`Hardcover said: ${String(err)}`);
        return load();
      })
      .catch((err) => {
        status.textContent = String(err?.message ?? 'Could not save.');
        save.disabled = false;
      });
  });
  // Finishing moves the book to Read: ask for a second click first.
  done.addEventListener('click', () => {
    if (done.dataset.armed !== 'yes') {
      done.dataset.armed = 'yes';
      done.textContent = 'Mark as read?';
      setTimeout(() => {
        done.dataset.armed = '';
        done.textContent = 'Finished';
      }, 4000);
      return;
    }
    done.disabled = true;
    gql(
      'mutation Finish($id: Int!) { update_user_book(id: $id, object: {status_id: 3}) { error user_book { id status_id } } }',
      { id: Number(entry.id) },
    )
      .then((d) => {
        const err = d?.update_user_book?.error;
        if (err) throw new Error(`Hardcover said: ${String(err)}`);
        return load();
      })
      .catch((err) => {
        status.textContent = String(err?.message ?? 'Could not save.');
        done.disabled = false;
      });
  });

  text.append(
    priv(el('p', 'title', String(b.title ?? 'Untitled'))),
    priv(el('p', 'small', authors(b))),
    bar,
    status,
    form,
  );
  li.append(img, text);
  return li;
}

function renderGoal(goals) {
  const today = Date.now();
  const goal =
    goals.find(
      (g) => Date.parse(g?.end_date) >= today - DAY && Date.parse(g?.start_date) <= today,
    ) ?? goals[0];
  if (!goal) {
    $('goal-big').textContent = 'No goal set';
    $('goal-fill').style.width = '0%';
    $('goal-pace').hidden = true;
    $('goal-pace-text').textContent = 'Set a reading goal on Hardcover to see your pace.';
    return;
  }
  const target = Number(goal.goal) || 0;
  const done = Number(goal.progress) || 0;
  const metric = String(goal.metric ?? 'book');
  const unit = metric.replace(/s$/u, '');
  const start = Date.parse(goal.start_date);
  const end = Date.parse(goal.end_date) + DAY;
  const elapsed =
    Number.isFinite(start) && end > start
      ? Math.min(1, Math.max(0, (today - start) / (end - start)))
      : 0;
  const expected = target * elapsed;
  const share = target > 0 ? Math.min(1, done / target) : 0;
  $('goal-big').textContent =
    `${fmt.format(done)} of ${fmt.format(target)} ${unit}${target === 1 ? '' : 's'}`;
  $('goal-fill').style.width = `${String(Math.round(share * 100))}%`;
  $('goal-pace').hidden = false;
  $('goal-pace').style.left = `${String(Math.round(elapsed * 100))}%`;
  const ahead = Math.round(done - expected);
  const left = Math.max(0, Math.ceil((end - today) / DAY));
  $('goal-pace-text').textContent =
    done >= target
      ? 'Goal reached. Well read!'
      : `${ahead >= 0 ? `${fmt.format(ahead)} ahead of` : `${fmt.format(-ahead)} behind`} pace · ${fmt.format(left)} days left`;
  $('goal-track').setAttribute(
    'aria-label',
    `Reading goal: ${fmt.format(done)} of ${fmt.format(target)} ${metric}, ${String(Math.round(elapsed * 100))}% of the time gone`,
  );
}

async function load() {
  try {
    const data = await gql(QUERY);
    const me = Array.isArray(data?.me) ? data.me[0] : data?.me;
    if (!me) return say('Hardcover did not say who the token belongs to.');
    $('user').textContent = `${String(me.username ?? 'You')} · Reading desk`;
    const reading = Array.isArray(me.reading) ? me.reading : [];
    $('reading-title').textContent = `Currently reading · ${String(reading.length)}`;
    // Leave the list alone while a page number is being typed.
    if (!$('books').contains(document.activeElement)) {
      $('books').replaceChildren(...reading.map(bookRow));
    }
    if (reading.length === 0)
      $('books').append(el('li', 'small', 'Nothing on your Currently Reading shelf.'));

    renderGoal(Array.isArray(me.goals) ? me.goals : []);

    const counts = new Map();
    for (const s of Array.isArray(me.shelves) ? me.shelves : [])
      counts.set(s?.status_id, (counts.get(s?.status_id) ?? 0) + 1);
    $('shelves').replaceChildren(
      ...SHELVES.map(([id, name]) => {
        const li = el('li');
        li.append(el('span', 'small', name), el('span', 'num', fmt.format(counts.get(id) ?? 0)));
        return li;
      }),
    );

    const next = Array.isArray(me.next) ? me.next : [];
    $('next').replaceChildren(
      ...next.map((n) => {
        const li = el('li');
        li.append(
          priv(el('span', 'title', String(n?.book?.title ?? 'Untitled'))),
          priv(el('span', 'small', authors(n?.book))),
        );
        return li;
      }),
    );
    if (next.length === 0) $('next').append(el('li', 'small', 'Your Want to Read shelf is empty.'));
    say('');
    $('note').textContent =
      `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
  } catch (err) {
    say(
      err?.code
        ? `Could not reach Hardcover (${String(err.code)}).`
        : String(err?.message ?? 'Error'),
    );
  }
}

dash.refresh(900, load);
