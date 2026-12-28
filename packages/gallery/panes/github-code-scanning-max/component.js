// Open code scanning alerts across up to five GitHub repositories every hour, a 12-week chart of
// open alerts (from open, fixed and dismissed times), severity and repository filters, and dismiss.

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
const summary = document.getElementById('summary');
const reposBar = document.getElementById('repos');
const levelButtons = [...document.querySelectorAll('.levels button')].map(
  (b) => /** @type {HTMLButtonElement} */ (b),
);
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const SECURITY = ['critical', 'high', 'medium', 'low'];
const ORDER = [...SECURITY, 'error', 'warning', 'note'];
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
const REASONS = [
  ['false positive', 'False positive'],
  ["won't fix", 'Won’t fix'],
  ['used in tests', 'Used in tests'],
];
const WEEK = 7 * 86_400_000;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/** @type {{ repo: string, a: any }[]} */
let open = [];
/** @type {{ repo: string, a: any }[]} */
let seen = [];
/** @type {string[]} */
let repos = [];
let level = 'all';
let onlyRepo = '';
let dismissing = '';
let loaded = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status, repo) {
  const where = repo ? ` for ${repo}` : '';
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403)
    return `GitHub answered 403${where} — the token needs Code scanning alerts access, or scanning is off`;
  if (status === 404) return `GitHub answered 404${where} — check the name and token access`;
  if (status === 422) return 'GitHub answered 422 — that alert can no longer be dismissed';
  return `GitHub answered ${String(status)}${where}`;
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

function levelOf(a) {
  const sec = String(a.rule?.security_severity_level ?? '');
  if (SECURITY.includes(sec)) return sec;
  const sev = String(a.rule?.severity ?? 'note');
  return ORDER.includes(sev) ? sev : 'note';
}
const group = (a) => (SECURITY.includes(levelOf(a)) ? levelOf(a) : 'other');
const keyOf = (x) => `${x.repo}#${String(x.a.number)}`;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, cls, onClick) {
  const b = /** @type {HTMLButtonElement} */ (el('button', cls, text));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** Open alerts at the end of each of the last 12 weeks, from open and close times. */
function drawTrend(items) {
  const line = document.getElementById('line');
  const area = document.getElementById('area');
  const chart = document.getElementById('chart');
  const now = Date.now();
  const ends = Array.from({ length: 13 }, (_, i) => now - (12 - i) * WEEK);
  const counts = ends.map(
    (t) =>
      items.filter(({ a }) => {
        const created = Date.parse(a.created_at);
        const closed = Date.parse(a.fixed_at ?? a.dismissed_at ?? '');
        return created <= t && !(closed <= t) && (a.state === 'open' || Number.isFinite(closed));
      }).length,
  );
  const high = Math.max(1, ...counts);
  const pts = counts
    .map((c, i) => `${((i / 12) * 300).toFixed(1)},${(58 - (c / high) * 54).toFixed(1)}`)
    .join(' ');
  line.setAttribute('points', pts);
  area.setAttribute('d', `M0,60 L${pts.replaceAll(' ', ' L')} L300,60 Z`);
  const change = counts[12] - counts[0];
  chart.setAttribute(
    'aria-label',
    `Open alerts over the last 12 weeks: ${String(counts[0])} on ${day.format(ends[0])}, ${String(counts[12])} now, highest ${String(Math.max(...counts))}`,
  );
  document.getElementById('trend-note').textContent =
    `12 weeks: ${String(counts[0])} → ${String(counts[12])} open (${change > 0 ? '+' : change < 0 ? '−' : '±'}${String(Math.abs(change))})`;
}

function dismissForm(x) {
  const form = el('div', 'dismiss');
  const reason = /** @type {HTMLSelectElement} */ (el('select'));
  reason.setAttribute('aria-label', 'Reason');
  for (const [value, label] of REASONS) {
    const o = /** @type {HTMLOptionElement} */ (el('option', '', label));
    o.value = value;
    reason.append(o);
  }
  const comment = /** @type {HTMLInputElement} */ (el('input'));
  comment.type = 'text';
  comment.maxLength = 280;
  comment.placeholder = 'Comment (optional)';
  comment.setAttribute('aria-label', 'Comment');
  form.append(
    reason,
    comment,
    button('Dismiss alert', 'act go', () => dismiss(x, reason.value, comment.value.trim())),
    button('Cancel', 'act', () => {
      dismissing = '';
      render();
    }),
  );
  return form;
}

async function dismiss(x, reason, comment) {
  for (const b of list.querySelectorAll('button'))
    /** @type {HTMLButtonElement} */ (b).disabled = true;
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${x.repo}/code-scanning/alerts/${String(Number(x.a.number))}`,
      {
        method: 'PATCH',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify(
          comment
            ? { state: 'dismissed', dismissed_reason: reason, dismissed_comment: comment }
            : { state: 'dismissed', dismissed_reason: reason },
        ),
      },
    );
    if (res.ok) {
      open = open.filter((y) => keyOf(y) !== keyOf(x));
      note.textContent = `Dismissed #${String(x.a.number)} in ${x.repo}`;
      dismissing = '';
    } else note.textContent = problem(res.status, '');
  } catch (err) {
    note.textContent = failure(err);
  }
  render();
}

function row(x) {
  const a = x.a;
  const lvl = levelOf(a);
  const li = el('li', 'alert');
  const name = String(a.rule?.description || a.rule?.name || a.rule?.id || 'Alert');
  const title = el('span', 'title');
  const url = String(a.html_url ?? '');
  if (url.startsWith('https://github.com/')) {
    const link = el('a', '', name);
    link.setAttribute('href', url);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    title.append(link);
  } else title.textContent = name;
  title.title = name;
  const loc = a.most_recent_instance?.location;
  const where = loc?.path
    ? `${String(loc.path)}${loc.start_line ? `:${String(loc.start_line)}` : ''}`
    : '';
  const detail = el(
    'span',
    'detail',
    [
      `${x.repo}#${String(a.number)}`,
      String(a.tool?.name ?? ''),
      where,
      ago(Date.parse(a.created_at)),
    ]
      .filter(Boolean)
      .join(' · '),
  );
  detail.title = detail.textContent;
  detail.dataset.dashPrivate = '';
  const ask = button('Dismiss', 'act', () => {
    dismissing = keyOf(x);
    render();
  });
  ask.setAttribute('aria-label', `Dismiss alert ${String(a.number)} in ${x.repo}: ${name}`);
  li.append(el('span', `sev ${lvl}`, lvl), title, ask, detail);
  if (dismissing === keyOf(x)) li.append(dismissForm(x));
  return li;
}

function render() {
  const scoped = open.filter((x) => !onlyRepo || x.repo === onlyRepo);
  for (const b of levelButtons) {
    const l = b.dataset.level ?? 'all';
    const n = l === 'all' ? scoped.length : scoped.filter((x) => group(x.a) === l).length;
    b.textContent = `${l[0].toUpperCase()}${l.slice(1)}${loaded ? ` · ${String(n)}` : ''}`;
    b.setAttribute('aria-pressed', String(l === level));
  }
  const shown = scoped
    .filter((x) => level === 'all' || group(x.a) === level)
    .sort(
      (p, q) =>
        ORDER.indexOf(levelOf(p.a)) - ORDER.indexOf(levelOf(q.a)) ||
        Date.parse(p.a.created_at) - Date.parse(q.a.created_at),
    );
  summary.textContent = loaded ? `${String(scoped.length)} open` : '';
  if (loaded && shown.length === 0)
    list.replaceChildren(el('li', 'empty', 'No open alerts here. Nice.'));
  else list.replaceChildren(...shown.map(row));
  const seenScoped = seen.filter((x) => !onlyRepo || x.repo === onlyRepo);
  if (loaded) drawTrend(seenScoped);
}

function renderRepos() {
  if (repos.length < 2) {
    reposBar.replaceChildren();
    return;
  }
  const chip = (label, value) => {
    const b = button(label, '', () => {
      onlyRepo = value;
      renderRepos();
      render();
    });
    b.setAttribute('aria-pressed', String(onlyRepo === value));
    if (value) b.dataset.dashPrivate = '';
    return b;
  };
  reposBar.replaceChildren(
    chip('All repositories', ''),
    ...repos.map((r) =>
      chip(`${r.split('/')[1]} · ${String(open.filter((x) => x.repo === r).length)}`, r),
    ),
  );
}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok) return { error: res.status, body: [] };
  /** @type {any} */
  const body = await res.json();
  return {
    error: 0,
    body: Array.isArray(body) ? body.filter((a) => a && typeof a.number === 'number') : [],
  };
}

async function load() {
  repos = [
    ...new Set(
      (Array.isArray(dash.props.repos) ? dash.props.repos : [])
        .map((r) => String(r).trim())
        .filter((r) => REPO.test(r) && r !== 'owner/repo'),
    ),
  ].slice(0, 5);
  if (repos.length === 0) {
    note.textContent = 'Add repositories as owner/repo in the pane settings';
    return;
  }
  try {
    const answers = await Promise.all(
      repos.map(async (repo) => {
        const base = `https://api.github.com/repos/${repo}/code-scanning/alerts`;
        const [now, recent] = await Promise.all([
          get(`${base}?state=open&per_page=100`),
          get(`${base}?sort=updated&direction=desc&per_page=100`),
        ]);
        return {
          repo,
          error: now.error ? problem(now.error, repo) : '',
          now: now.body,
          recent: recent.body,
        };
      }),
    );
    open = answers.flatMap((r) => r.now.map((a) => ({ repo: r.repo, a })));
    /** @type {Map<string, { repo: string, a: any }>} */
    const all = new Map();
    for (const r of answers)
      for (const a of [...r.recent, ...r.now])
        all.set(`${r.repo}#${String(a.number)}`, { repo: r.repo, a });
    seen = [...all.values()];
    if (onlyRepo && !repos.includes(onlyRepo)) onlyRepo = '';
    loaded = true;
    const errors = answers.filter((r) => r.error).map((r) => r.error);
    note.textContent =
      errors[0] ??
      `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    renderRepos();
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

for (const b of levelButtons)
  b.addEventListener('click', () => {
    level = b.dataset.level ?? 'all';
    render();
  });

render();
dash.refresh(3600, load);
dash.onProps(load);
