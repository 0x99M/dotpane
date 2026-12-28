// Lists the open pull requests of a Bitbucket Cloud repository every 5 minutes, the longest
// waiting first, with author, branches, approvals, comments and draft or changes-requested marks.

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
const count = document.getElementById('count');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const FIELDS = [
  'size',
  'values.id',
  'values.title',
  'values.draft',
  'values.created_on',
  'values.comment_count',
  'values.author.display_name',
  'values.source.branch.name',
  'values.destination.branch.name',
  'values.links.html.href',
  'values.participants.role',
  'values.participants.approved',
  'values.participants.state',
].join(',');

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'Bitbucket answered 401 — check the access token';
  if (status === 403) return 'Bitbucket answered 403 — the token has no access to this repository';
  if (status === 404) return 'Bitbucket answered 404 — check the workspace and repository';
  if (status === 429) return 'Bitbucket answered 429 — too many calls, trying again later';
  return `Bitbucket answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Bitbucket access token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Bitbucket took too long to answer';
    default:
      return err?.code
        ? `Could not reach Bitbucket (${String(err.code)})`
        : 'Could not read Bitbucket’s answer';
  }
}

function chip(text, kind) {
  const span = document.createElement('span');
  span.className = `chip ${kind}`;
  span.textContent = text;
  return span;
}

function row(pr) {
  const li = document.createElement('li');
  const id = document.createElement('span');
  id.className = 'number';
  id.textContent = `#${String(pr.id)}`;
  const title = document.createElement('span');
  title.dataset.dashPrivate = '';
  title.className = 'title';
  const url = String(pr.links?.html?.href ?? '');
  if (url.startsWith('https://bitbucket.org/')) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = String(pr.title ?? '');
    title.append(a);
  } else title.textContent = String(pr.title ?? '');
  title.title = String(pr.title ?? '');
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = ago(Date.parse(pr.created_on));
  const meta = document.createElement('span');
  meta.className = 'meta';
  const people = Array.isArray(pr.participants) ? pr.participants : [];
  const reviewers = people.filter((p) => p?.role === 'REVIEWER');
  const approved = people.filter((p) => p?.approved === true || p?.state === 'approved').length;
  const changes = people.some((p) => p?.state === 'changes_requested');
  const where = document.createElement('span');
  where.className = 'where';
  where.dataset.dashPrivate = '';
  where.textContent = [
    String(pr.author?.display_name ?? 'someone'),
    `${String(pr.source?.branch?.name ?? '?')} → ${String(pr.destination?.branch?.name ?? '?')}`,
  ].join(' · ');
  meta.append(where);
  if (pr.draft === true) meta.append(chip('Draft', 'draft'));
  if (changes) meta.append(chip('Changes requested', 'changes'));
  if (approved > 0 || reviewers.length > 0)
    meta.append(
      chip(
        `✓ ${String(approved)}${reviewers.length ? `/${String(reviewers.length)}` : ''}`,
        approved > 0 ? 'ok' : 'plain',
      ),
    );
  const comments = Number(pr.comment_count) || 0;
  if (comments > 0)
    meta.append(chip(`${String(comments)} comment${comments === 1 ? '' : 's'}`, 'plain'));
  li.append(id, title, age, meta);
  return li;
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo;
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as workspace/repository in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.bitbucket.org/2.0/repositories/${repo}/pullrequests?state=OPEN&pagelen=50&sort=created_on&fields=${FIELDS}`,
      {
        headers: {
          authorization: 'Bearer {{secrets.BITBUCKET_TOKEN}}',
          accept: 'application/json',
        },
      },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const prs = (Array.isArray(body?.values) ? body.values : []).filter(
      (p) => p && typeof p.id === 'number',
    );
    const total = Number(body?.size);
    count.textContent = `Open pull requests · ${String(Number.isFinite(total) ? total : prs.length)}`;
    list.replaceChildren(...prs.map(row));
    note.textContent = prs.length === 0 ? 'Nothing waiting for review.' : '';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
