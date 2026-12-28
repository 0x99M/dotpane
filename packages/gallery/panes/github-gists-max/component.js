// Your GitHub gists every 15 minutes, with a preview of each file of the picked gist (one call when
// picked) and a form that creates a new public or secret gist (POST).

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const note = document.getElementById('note');
const preview = document.getElementById('preview');
const form = document.getElementById('form');
const tabs = document.getElementById('tabs');
const code = document.getElementById('code');
const newButton = /** @type {HTMLButtonElement} */ (document.getElementById('new'));
const createButton = /** @type {HTMLButtonElement} */ (document.getElementById('f-create'));
const desc = /** @type {HTMLInputElement} */ (document.getElementById('f-desc'));
const fileName = /** @type {HTMLInputElement} */ (document.getElementById('f-name'));
const text = /** @type {HTMLTextAreaElement} */ (document.getElementById('f-text'));
const isPublic = /** @type {HTMLInputElement} */ (document.getElementById('f-public'));
const API = 'https://api.github.com';
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
const SHOW = 20000;
const MAX_TEXT = 200000;

/** @type {any[]} */
let gists = [];
let picked = '';
/** Full gists by id, with file contents. @type {Map<string, any>} */
const full = new Map();
let file = '';

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403 || status === 429)
    return `GitHub answered ${String(status)} — the token has no Gists access or hit its rate limit`;
  if (status === 404) return 'GitHub answered 404 — the gist is gone or the token cannot see it';
  if (status === 422) return 'GitHub answered 422 — check the file name and text';
  return `GitHub answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitHub token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitHub took too long to answer';
    case 'PROXY_REQUEST_TOO_LARGE':
      return 'That text is too large to send';
    default:
      return err?.code
        ? `Could not reach GitHub (${String(err.code)})`
        : 'Could not read GitHub’s answer';
  }
}

function filesOf(g) {
  return Object.values(g?.files ?? {}).filter((f) => f && typeof f === 'object');
}

function titleOf(g) {
  return String(g.description ?? '').trim() || String(filesOf(g)[0]?.filename ?? 'Untitled gist');
}

function renderList() {
  list.replaceChildren(
    ...gists.map((g) => {
      const files = filesOf(g);
      const langs = [
        ...new Set(
          files
            .map((f) => f.language)
            .filter(Boolean)
            .map(String),
        ),
      ];
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(g.id === picked));
      const t = document.createElement('span');
      t.className = 'g-title';
      t.textContent = titleOf(g);
      t.dataset.dashPrivate = '';
      const age = document.createElement('span');
      age.className = 'g-age';
      age.textContent = ago(Date.parse(g.updated_at));
      const meta = document.createElement('span');
      meta.className = 'g-meta';
      meta.dataset.dashPrivate = '';
      if (g.public === false) {
        const s = document.createElement('span');
        s.className = 'secret';
        s.textContent = 'Secret';
        meta.append(s);
      }
      meta.append(
        [
          files.length === 1 ? String(files[0].filename) : `${String(files.length)} files`,
          langs.join(', '),
        ]
          .filter(Boolean)
          .join(' · '),
      );
      b.append(t, age, meta);
      b.addEventListener('click', () => pick(String(g.id)));
      li.append(b);
      return li;
    }),
  );
}

function renderPreview() {
  const g = full.get(picked) ?? gists.find((x) => x.id === picked);
  const title = document.getElementById('p-title');
  const meta = document.getElementById('p-meta');
  if (!g) {
    title.textContent = gists.length ? 'Pick a gist' : 'No gists yet';
    meta.textContent = '';
    tabs.replaceChildren();
    code.textContent = '';
    return;
  }
  const url = String(g.html_url ?? '');
  if (url.startsWith('https://gist.github.com/')) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = titleOf(g);
    title.replaceChildren(a);
  } else title.textContent = titleOf(g);
  meta.textContent = [
    g.public === false ? 'Secret' : 'Public',
    `updated ${ago(Date.parse(g.updated_at))}`,
    Number(g.comments) > 0 ? `${String(g.comments)} comments` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  title.dataset.dashPrivate = '';
  const files = filesOf(g);
  if (!files.some((f) => f.filename === file)) file = String(files[0]?.filename ?? '');
  tabs.replaceChildren(
    ...files.map((f) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(f.filename === file));
      b.textContent = String(f.filename ?? 'file');
      b.dataset.dashPrivate = '';
      b.addEventListener('click', () => {
        file = String(f.filename ?? '');
        renderPreview();
      });
      return b;
    }),
  );
  const current = files.find((f) => f.filename === file);
  if (!full.has(picked)) code.textContent = 'Loading…';
  else if (typeof current?.content !== 'string')
    code.textContent = 'This file has no text preview.';
  else {
    const body = current.content;
    const cut = body.length > SHOW || current.truncated === true;
    code.textContent = `${body.slice(0, SHOW)}${cut ? '\n… (cut short, open it on GitHub for the rest)' : ''}`;
  }
}

async function pick(id) {
  picked = id;
  renderList();
  renderPreview();
  if (full.has(id)) return;
  try {
    const res = await dash.fetch(`${API}/gists/${encodeURIComponent(id)}`, {
      headers: HEADERS,
      cache: 300,
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const g = await res.json();
    full.set(id, g);
    if (picked === id) renderPreview();
  } catch (err) {
    note.textContent = failure(err);
  }
}

function showForm(open) {
  form.hidden = !open;
  preview.hidden = open;
  newButton.setAttribute('aria-expanded', String(open));
  newButton.textContent = open ? 'Close' : 'New gist';
  if (open) fileName.focus();
}

async function create() {
  const name = fileName.value.trim();
  const body = text.value;
  if (!name || /[/\\]/u.test(name)) {
    note.textContent = 'Give the file a name without slashes';
    return;
  }
  if (!body.trim()) {
    note.textContent = 'Write some text for the file';
    return;
  }
  if (body.length > MAX_TEXT) {
    note.textContent = 'That text is too large to send from here';
    return;
  }
  createButton.disabled = true;
  try {
    const res = await dash.fetch(`${API}/gists`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({
        description: desc.value.trim(),
        public: isPublic.checked,
        files: { [name]: { content: body } },
      }),
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const g = await res.json();
    if (g?.id) {
      full.set(String(g.id), g);
      gists = [g, ...gists.filter((x) => x.id !== g.id)];
      picked = String(g.id);
      file = name;
    }
    desc.value = '';
    fileName.value = '';
    text.value = '';
    isPublic.checked = false;
    note.textContent = `Created ${name}`;
    showForm(false);
    renderList();
    renderPreview();
  } catch (err) {
    note.textContent = failure(err);
  } finally {
    createButton.disabled = false;
  }
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count) || 20), 5), 50);
  try {
    const res = await dash.fetch(`${API}/gists?per_page=${String(count)}`, { headers: HEADERS });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    gists = Array.isArray(body) ? body.filter((g) => g && g.id) : [];
    for (const g of gists) {
      const old = full.get(String(g.id));
      if (old && old.updated_at !== g.updated_at) full.delete(String(g.id));
    }
    note.textContent = '';
    renderList();
    if (!gists.some((g) => g.id === picked)) picked = '';
    const target = picked || String(gists[0]?.id ?? '');
    if (target) await pick(target);
    else renderPreview();
  } catch (err) {
    note.textContent = failure(err);
  }
}

newButton.addEventListener('click', () => showForm(form.hidden));
document.getElementById('f-cancel').addEventListener('click', () => showForm(false));
createButton.addEventListener('click', () => {
  create().catch((err) => {
    note.textContent = failure(err);
  });
});

dash.refresh(900, load);
dash.onProps(load);
