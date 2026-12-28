// Lists your most recently updated GitHub gists every 15 minutes: description or first file,
// files and languages, a mark for secret gists, comments and when each changed.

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
    default:
      return err?.code
        ? `Could not reach GitHub (${String(err.code)})`
        : 'Could not read GitHub’s answer';
  }
}

function row(g) {
  const files = Object.values(g.files ?? {}).filter((f) => f && typeof f === 'object');
  const names = files.map((f) => String(f.filename ?? '')).filter(Boolean);
  const langs = [
    ...new Set(
      files
        .map((f) => f.language)
        .filter(Boolean)
        .map(String),
    ),
  ];
  const li = document.createElement('li');
  const title = document.createElement('span');
  title.className = 'title';
  const text = String(g.description ?? '').trim() || names[0] || 'Untitled gist';
  const url = String(g.html_url ?? '');
  if (url.startsWith('https://gist.github.com/')) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    title.append(a);
  } else title.textContent = text;
  title.title = text;
  title.dataset.dashPrivate = '';
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = ago(Date.parse(g.updated_at));
  const meta = document.createElement('span');
  meta.className = 'meta';
  if (g.public === false) {
    const secret = document.createElement('span');
    secret.className = 'secret';
    secret.textContent = 'Secret';
    meta.append(secret);
  }
  const fileText = document.createElement('span');
  fileText.className = 'files';
  fileText.textContent = [
    names.length === 1 ? names[0] : `${String(names.length)} files`,
    langs.join(', '),
    Number(g.comments) > 0 ? `${String(g.comments)} comments` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  fileText.title = names.join(', ');
  fileText.dataset.dashPrivate = '';
  meta.append(fileText);
  li.append(title, age, meta);
  return li;
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count) || 15), 5), 30);
  try {
    const res = await dash.fetch(`https://api.github.com/gists?per_page=${String(count)}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
      },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const gists = Array.isArray(body) ? body.filter((g) => g && g.id) : [];
    const secret = gists.filter((g) => g.public === false).length;
    document.getElementById('count').textContent = gists.length
      ? `${String(gists.length)}${secret ? ` · ${String(secret)} secret` : ''}`
      : '';
    note.textContent = gists.length === 0 ? 'No gists yet.' : '';
    list.replaceChildren(...gists.map(row));
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
