// Lists the open pull requests of a GitHub repository every 5 minutes, the longest waiting
// first, with who opened each one and how long ago.
const list = document.getElementById('list');
const note = document.getElementById('note');
const count = document.getElementById('count');
const empty = document.getElementById('empty');

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min`;
  return min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

/** What went wrong, in words, under the data (LR-89): a pane's log isn't shown on a canvas. */
function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403) return 'GitHub answered 403 — the token has no access';
  if (status === 404) return 'GitHub answered 404 — check the repository name';
  if (status === 429) return 'GitHub answered 429 — too many calls, trying again soon';
  return `GitHub answered ${status}`;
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
      return err?.code ? `Could not reach GitHub (${err.code})` : 'Could not read GitHub’s answer';
  }
}

async function load() {
  const repo = String(dash.props.repo);
  document.getElementById('repo').textContent = repo;
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/pulls?state=open&sort=created&direction=asc&per_page=30`,
      {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        },
      },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return dash.log('GitHub answered', res.status);
    }

    /** @type {{ number: number, title: string, draft: boolean, created_at: string, user: { login: string } | null }[]} */
    const pulls = await res.json();
    note.textContent = '';
    count.textContent = `Open pull requests · ${pulls.length}${pulls.length === 30 ? '+' : ''}`;
    empty.hidden = pulls.length > 0;
    list.replaceChildren(
      ...pulls.map((p) => {
        const li = document.createElement('li');
        li.innerHTML =
          '<span class="number"></span><span class="title" data-dash-private></span><span class="age"></span><span class="by" data-dash-private></span>';
        const [number, title, age, by] = li.children;
        number.textContent = `#${p.number}`;
        title.textContent = p.title;
        if (p.draft) {
          const draft = document.createElement('span');
          draft.className = 'draft';
          draft.textContent = 'Draft';
          title.append(draft);
        }
        age.textContent = ago(Date.parse(p.created_at));
        by.textContent = p.user ? `by ${p.user.login}` : '';
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
    dash.log('GitHub call failed:', err.code ?? err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
