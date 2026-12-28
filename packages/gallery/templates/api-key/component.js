// Template: an API with the user's key. The manifest declares the slot GITHUB_TOKEN and the
// hosts it may go to; the code writes {{secrets.GITHUB_TOKEN}} where the token belongs and
// Dotpane fills it in on the server, so the pane never sees it. A call with a secret always goes
// through Dotpane and counts against the user's calls, so keep the refresh slow.
const list = document.getElementById('list');
const msg = document.getElementById('msg');

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

/** What to tell the user for each error code dash.fetch can throw. */
function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add your GitHub token in the pane settings.';
    case 'PROXY_SECRET_HOST_MISMATCH':
      return 'Allow api.github.com for this token on the Secrets page.';
    case 'RATE_LIMITED':
      return 'Too many calls this minute. Trying again soon.';
    case 'QUOTA_EXCEEDED':
      return 'This month’s calls are used up.';
    case 'PROXY_TIMEOUT':
      return 'GitHub took too long to answer.';
    default:
      return `Could not reach GitHub (${String(err?.code ?? 'bad answer')}).`;
  }
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch(
      'https://api.github.com/search/issues?q=is%3Apr+is%3Aopen+author%3A%40me&sort=created&order=asc&per_page=10',
      {
        headers: {
          authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
          accept: 'application/vnd.github+json',
        },
      },
    );
    if (res.status === 401) return show('GitHub did not accept the token. Check it in settings.');
    if (!res.ok) return show(`GitHub answered ${String(res.status)}.`);
    const data = /** @type {any} */ (await res.json());
    const items = Array.isArray(data?.items) ? data.items : [];
    document.getElementById('total').textContent = `${String(Number(data?.total_count) || 0)} open`;
    if (items.length === 0) return list.replaceChildren(el('li', 'msg', 'No open pull requests.'));
    list.replaceChildren(
      ...items.map((pr) => {
        const li = el('li');
        const repo = String(pr?.repository_url ?? '').replace('https://api.github.com/repos/', '');
        li.append(
          priv(el('span', 'title', String(pr?.title ?? ''))),
          priv(el('span', 'repo', repo)),
        );
        return li;
      }),
    );
  } catch (err) {
    show(failure(err));
  }
}

dash.refresh(600, load);
