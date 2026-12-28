// Lists the unresolved issues of a Sentry project every 5 minutes, most recently seen first,
// with level, culprit, event and user counts. The host is one of Sentry's fixed regional hosts.
const list = document.getElementById('list');
const note = document.getElementById('note');
const SLUG = /^[a-z0-9][a-z0-9_-]{0,99}$/iu;
const HOSTS = {
  'US (sentry.io)': 'sentry.io',
  'US (us.sentry.io)': 'us.sentry.io',
  'EU (de.sentry.io)': 'de.sentry.io',
};
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function ago(t) {
  const min = Math.round((Date.now() - t) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function problem(status) {
  if (status === 401) return 'Sentry answered 401 — check the auth token';
  if (status === 403)
    return 'Sentry answered 403 — the token needs event:read for this organization';
  if (status === 404) return 'Sentry answered 404 — check the organization, project and region';
  return `Sentry answered ${status}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Sentry auth token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Sentry took too long to answer';
    default:
      return err?.code ? `Could not reach Sentry (${err.code})` : 'Could not read Sentry’s answer';
  }
}

async function load() {
  const org = String(dash.props.organization ?? '').trim();
  const project = String(dash.props.project ?? '').trim();
  const host = HOSTS[String(dash.props.region)] ?? 'sentry.io';
  document.getElementById('title').textContent = project
    ? `${project} · unresolved`
    : 'Sentry issues';
  if (!SLUG.test(org) || !SLUG.test(project)) {
    list.replaceChildren();
    note.textContent = 'Set the organization and project slugs in the pane settings';
    return;
  }
  const url = new URL(`https://${host}/api/0/organizations/${org}/issues/`);
  url.searchParams.set('project', project);
  url.searchParams.set('query', 'is:unresolved');
  url.searchParams.set('sort', 'date');
  url.searchParams.set('statsPeriod', '24h');
  url.searchParams.set('limit', '25');
  try {
    const res = await dash.fetch(url.toString(), {
      headers: { authorization: 'Bearer {{secrets.SENTRY_TOKEN}}' },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ id: string, shortId: string, title: string, culprit: string, level: string, count: string, userCount: number, lastSeen: string }[]} */
    const issues = await res.json();
    document.getElementById('count').textContent =
      `${issues.length}${issues.length === 25 ? '+' : ''} seen in 24 h`;
    note.textContent = issues.length === 0 ? 'No unresolved issues seen in the last 24 hours.' : '';
    list.replaceChildren(
      ...issues.map((issue) => {
        const li = document.createElement('li');
        const level = document.createElement('span');
        const lvl = String(issue.level ?? '');
        level.className = `level ${/^\w+$/u.test(lvl) ? lvl : ''}`;
        level.title = lvl;
        const title = document.createElement('span');
        title.className = 'title';
        title.textContent = String(issue.title ?? '');
        title.title = title.textContent;
        const events = document.createElement('span');
        events.className = 'events';
        const count = Number(issue.count) || 0;
        events.textContent = `${compact.format(count)} ${count === 1 ? 'event' : 'events'}`;
        const culprit = document.createElement('span');
        culprit.className = 'culprit';
        culprit.textContent = String(issue.culprit ?? '');
        const detail = document.createElement('span');
        detail.className = 'detail';
        const users = Number(issue.userCount) || 0;
        detail.textContent = [
          issue.shortId ?? '',
          `${compact.format(users)} ${users === 1 ? 'user' : 'users'}`,
          `last seen ${ago(Date.parse(issue.lastSeen))}`,
        ]
          .filter(Boolean)
          .join(' · ');
        li.append(level, title, events, culprit, detail);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
