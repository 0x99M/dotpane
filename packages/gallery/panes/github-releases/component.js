// Shows the latest GitHub release of up to five repositories every 30 minutes, newest first,
// with the tag, the release name and how long ago it was published.
const list = document.getElementById('list');
const note = document.getElementById('note');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const DAY = 86_400_000;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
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

/** One repository's latest release, or why there is none. */
async function latest(repo) {
  const res = await dash.fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
    },
    cache: 900,
  });
  if (res.status === 404) return { repo, missing: 'No release, or no access' };
  if (res.status === 401) return { repo, missing: 'GitHub answered 401 — check the token' };
  if (!res.ok) return { repo, missing: `GitHub answered ${res.status}` };
  /** @type {{ tag_name: string, name: string | null, published_at: string | null, prerelease: boolean }} */
  const release = await res.json();
  return { repo, release, time: Date.parse(release.published_at ?? '') };
}

async function load() {
  const repos = (Array.isArray(dash.props.repos) ? dash.props.repos : [])
    .map((r) => String(r).trim())
    .filter((r) => REPO.test(r))
    .slice(0, 5);
  if (repos.length === 0) {
    list.replaceChildren();
    note.textContent = 'Add repositories as owner/repo in the pane settings';
    return;
  }
  try {
    const rows = await Promise.all(repos.map(latest));
    rows.sort((a, b) => (b.time || 0) - (a.time || 0));
    note.textContent = '';
    list.replaceChildren(
      ...rows.map((row) => {
        const li = document.createElement('li');
        const repo = document.createElement('span');
        repo.className = 'repo';
        repo.textContent = row.repo;
        repo.dataset.dashPrivate = '';
        const tag = document.createElement('span');
        tag.className = 'tag';
        const age = document.createElement('span');
        age.className = 'age';
        const name = document.createElement('span');
        name.className = 'name';
        name.dataset.dashPrivate = '';
        if (!row.release) {
          li.className = 'missing';
          tag.textContent = row.missing;
        } else {
          tag.textContent = String(row.release.tag_name ?? '');
          if (Date.now() - row.time < 3 * DAY) {
            const badge = document.createElement('span');
            badge.className = 'new';
            badge.textContent = 'New';
            tag.append(badge);
          }
          age.textContent = ago(row.time);
          const title = String(row.release.name ?? '').trim();
          name.textContent = title && title !== row.release.tag_name ? title : '';
        }
        li.append(repo, age, tag, name);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
