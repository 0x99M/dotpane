// Every 5 minutes, lists a Sentry project's unresolved issues with an event sparkline and Resolve
// / Ignore buttons (PUT); once an hour, the crash-free session rate of its busiest releases.
const list = document.getElementById('list');
const releases = document.getElementById('releases');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3_600_000;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,99}$/iu;
const HOSTS = {
  'US (sentry.io)': 'sentry.io',
  'US (us.sentry.io)': 'us.sentry.io',
  'EU (de.sentry.io)': 'de.sentry.io',
};
const HEADERS = { authorization: 'Bearer {{secrets.SENTRY_TOKEN}}' };
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
let healthKey = '';
let healthAt = 0;

function ago(t) {
  const min = Math.round((Date.now() - t) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function problem(status) {
  if (status === 401) return 'Sentry answered 401 — check the auth token';
  if (status === 403) return 'Sentry answered 403 — the token lacks a scope for this';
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

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function spark(points, title) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 90 22');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const values = points.map((p) => Number(Array.isArray(p) ? p[1] : 0) || 0);
  const high = Math.max(...values, 1);
  const step = 90 / Math.max(values.length - 1, 1);
  const line = values
    .map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)} ${(21 - (v / high) * 19).toFixed(1)}`)
    .join(' ');
  if (values.length > 1) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', `${line} L90 22 L0 22 Z`);
    svg.append(path);
  }
  svg.setAttribute(
    'aria-label',
    `${title}: ${values.reduce((a, b) => a + b, 0)} events, peak ${high}`,
  );
  return svg;
}

function actionButton(label, className, ctx, issue, li) {
  const button = el('button', className, label);
  button.type = 'button';
  button.setAttribute('aria-label', `${label} ${issue.shortId ?? 'issue'}`);
  button.addEventListener('click', async () => {
    const id = String(issue.id ?? '');
    if (!/^\d+$/u.test(id)) return;
    // LR-91: it changes the issue for the whole team, so it asks for a second click.
    if (button.dataset.armed !== 'true') {
      for (const b of li.querySelectorAll('button')) b.dataset.armed = 'false';
      button.dataset.armed = 'true';
      button.textContent = `Click again to ${label.toLowerCase()}`;
      return;
    }
    for (const b of li.querySelectorAll('button')) b.disabled = true;
    try {
      const res = await dash.fetch(
        `https://${ctx.host}/api/0/organizations/${ctx.org}/issues/${id}/`,
        {
          method: 'PUT',
          headers: { ...HEADERS, 'content-type': 'application/json' },
          body: JSON.stringify({ status: className === 'resolve' ? 'resolved' : 'ignored' }),
        },
      );
      if (res.ok) {
        li.remove();
        note.textContent = `${issue.shortId ?? 'Issue'} ${className === 'resolve' ? 'resolved' : 'ignored'}`;
        return;
      }
      note.textContent = problem(res.status);
    } catch (err) {
      note.textContent = failure(err);
    }
    for (const b of li.querySelectorAll('button')) b.disabled = false;
  });
  return button;
}

function renderIssues(ctx, issues, periodKey) {
  list.replaceChildren(
    ...issues.map((issue) => {
      const li = el('li');
      const lvl = String(issue.level ?? '');
      const level = el('span', `level ${/^\w+$/u.test(lvl) ? lvl : ''}`);
      level.title = lvl;
      const title = el('span', 'title', String(issue.title ?? ''));
      title.title = `${title.textContent}\n${issue.culprit ?? ''}`;
      const users = Number(issue.userCount) || 0;
      const detail = el(
        'span',
        'detail',
        [
          issue.shortId ?? '',
          issue.culprit ?? '',
          `${compact.format(users)} ${users === 1 ? 'user' : 'users'}`,
          ago(Date.parse(issue.lastSeen)),
        ]
          .filter(Boolean)
          .join(' · '),
      );
      const points = issue.stats?.[periodKey] ?? Object.values(issue.stats ?? {})[0] ?? [];
      const total = points.reduce((n, p) => n + (Number(Array.isArray(p) ? p[1] : 0) || 0), 0);
      const sparkBox = el('span', 'spark');
      sparkBox.append(
        spark(points, String(issue.shortId ?? 'issue')),
        el('span', '', `${compact.format(total)} in ${periodKey}`),
      );
      const actions = el('span', 'actions');
      li.append(level, title, sparkBox, actions, detail);
      actions.append(
        actionButton('Resolve', 'resolve', ctx, issue, li),
        actionButton('Ignore', 'ignore', ctx, issue, li),
      );
      return li;
    }),
  );
  if (issues.length === 0) list.append(el('li', '', 'No unresolved issues in this period.'));
}

async function loadHealth(ctx) {
  const url = new URL(`https://${ctx.host}/api/0/organizations/${ctx.org}/sessions/`);
  url.searchParams.append('field', 'sum(session)');
  url.searchParams.append('field', 'crash_free_rate(session)');
  url.searchParams.set('groupBy', 'release');
  url.searchParams.set('project', ctx.project);
  url.searchParams.set('statsPeriod', '14d');
  url.searchParams.set('interval', '1d');
  url.searchParams.set('orderBy', '-sum(session)');
  url.searchParams.set('per_page', '4');
  url.searchParams.set('includeSeries', '0');
  const res = await dash.fetch(url.toString(), { headers: HEADERS, cache: 3600 });
  if (!res.ok) {
    releases.replaceChildren(
      el(
        'li',
        'info',
        res.status === 403
          ? 'Release health needs a token with org:read'
          : `Release health: ${problem(res.status)}`,
      ),
    );
    return;
  }
  /** @type {{ groups: { by: { release: string }, totals: Record<string, number | null> }[] }} */
  const data = await res.json();
  const groups = (data.groups ?? []).filter((g) => g.by?.release);
  if (groups.length === 0) {
    releases.replaceChildren(
      el('li', 'info', 'No session data: release health is not set up for this project'),
    );
    return;
  }
  releases.replaceChildren(
    ...groups.map((g, i) => {
      const rate = Number(g.totals?.['crash_free_rate(session)']);
      const sessions = Number(g.totals?.['sum(session)']) || 0;
      const li = el(
        'li',
        [i === 0 ? 'first' : '', rate < 0.99 ? 'bad' : ''].filter(Boolean).join(' '),
      );
      const name = el('span', 'rel', String(g.by.release));
      name.title = name.textContent;
      const value = el('span', 'rate', Number.isFinite(rate) ? `${(rate * 100).toFixed(2)}%` : '–');
      li.append(name, value, el('span', 'sessions', `${compact.format(sessions)} sessions`));
      return li;
    }),
  );
}

async function load() {
  const org = String(dash.props.organization ?? '').trim();
  const project = String(dash.props.project ?? '').trim();
  const host = HOSTS[String(dash.props.region)] ?? 'sentry.io';
  const periodKey = dash.props.period === '14 days' ? '14d' : '24h';
  document.getElementById('title').textContent = project
    ? `${project} · unresolved`
    : 'Sentry triage';
  if (!SLUG.test(org) || !SLUG.test(project)) {
    note.textContent = 'Set the organization and project slugs in the pane settings';
    return;
  }
  const ctx = { host, org, project };
  const url = new URL(`https://${host}/api/0/organizations/${org}/issues/`);
  url.searchParams.set('project', project);
  url.searchParams.set('query', 'is:unresolved');
  url.searchParams.set('sort', 'freq');
  url.searchParams.set('statsPeriod', periodKey);
  url.searchParams.set('groupStatsPeriod', periodKey);
  url.searchParams.set('limit', '25');
  try {
    const res = await dash.fetch(url.toString(), { headers: HEADERS });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ id: string, shortId: string, title: string, culprit: string, level: string, count: string, userCount: number, lastSeen: string, stats: Record<string, [number, number][]> }[]} */
    const issues = await res.json();
    document.getElementById('count').textContent =
      `${issues.length}${issues.length === 25 ? '+' : ''} seen in ${periodKey === '14d' ? '14 days' : '24 h'} · most events first`;
    note.textContent = '';
    renderIssues(ctx, issues, periodKey);
    const key = `${host}/${org}/${project}`;
    if (key !== healthKey || Date.now() - healthAt > HOUR) {
      healthKey = key;
      healthAt = Date.now();
      await loadHealth(ctx);
    }
  } catch (err) {
    healthAt = 0;
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
