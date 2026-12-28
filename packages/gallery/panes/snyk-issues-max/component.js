// A Snyk organization's projects with their latest issue counts every hour, a 180-day trend saved
// once a day in the pane's storage, and the open issues of a chosen project (fixable filter).
const note = document.getElementById('note');
const list = document.getElementById('list');
const projectsEl = document.getElementById('projects');
const onlyFix = /** @type {HTMLInputElement} */ (document.getElementById('only-fix'));
const VERSION = '2024-10-15';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SLUG = /^[\w.-]+$/u;
const HOSTS = {
  'US (api.snyk.io)': 'api.snyk.io',
  'US-02 (api.us.snyk.io)': 'api.us.snyk.io',
  'EU (api.eu.snyk.io)': 'api.eu.snyk.io',
  'AU (api.au.snyk.io)': 'api.au.snyk.io',
};
const HEADERS = {
  authorization: 'token {{secrets.SNYK_TOKEN}}',
  accept: 'application/vnd.api+json',
};
const LEVELS = ['critical', 'high', 'medium', 'low'];
const KINDS = {
  package_vulnerability: 'Open source',
  license: 'Licence',
  code: 'Code',
  config: 'Infrastructure',
  cloud: 'Cloud',
  custom: 'Custom',
  secrets: 'Secrets',
};
const KEEP = 180;
const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/** @type {{ id: string, name: string, origin: string, counts: number[] }[]} */
let projects = [];
/** @type {any[]} */
let issues = [];
let picked = '';
let more = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'Snyk answered 401 — check the token and the region';
  if (status === 403)
    return 'Snyk answered 403 — API access needs an Enterprise plan and org access';
  if (status === 404) return 'Snyk answered 404 — check the organization';
  if (status === 429) return 'Snyk answered 429 — too many calls, trying again later';
  return `Snyk answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Snyk token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Snyk took too long to answer';
    default:
      return err?.code
        ? `Could not reach Snyk (${String(err.code)})`
        : 'Could not read Snyk’s answer';
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function get(url, cache) {
  const res = await dash.fetch(url, cache ? { headers: HEADERS, cache } : { headers: HEADERS });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  return body;
}

async function orgId(api, wanted) {
  if (UUID.test(wanted)) return { id: wanted, name: '' };
  const q = new URLSearchParams({ version: VERSION, limit: '100' });
  if (wanted) q.set('slug', wanted);
  const body = await get(`${api}/orgs?${q.toString()}`, 3600);
  const org = Array.isArray(body?.data) ? body.data[0] : null;
  if (!org?.id)
    throw new Error(
      wanted
        ? `Snyk has no organization “${wanted}” for this token`
        : 'This token sees no Snyk organization',
    );
  return { id: String(org.id), name: String(org.attributes?.name ?? org.attributes?.slug ?? '') };
}

const level = (i) => {
  const l = String(i.attributes?.effective_severity_level ?? 'low');
  return LEVELS.includes(l) ? l : 'low';
};
const fixable = (i) =>
  (Array.isArray(i.attributes?.coordinates) ? i.attributes.coordinates : []).some(
    (c) => c?.is_fixable_snyk || c?.is_upgradeable || c?.is_patchable,
  );
const weight = (c) => c[0] * 1e9 + c[1] * 1e6 + c[2] * 1e3 + c[3];

function stack(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  const bar = el('span', 'stack');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', LEVELS.map((l, i) => `${String(counts[i])} ${l}`).join(', '));
  if (total === 0) return bar;
  LEVELS.forEach((l, i) => {
    if (!counts[i]) return;
    const part = el('span', l);
    part.style.flexGrow = String(counts[i]);
    bar.append(part);
  });
  return bar;
}

function renderLevels(totals) {
  document.getElementById('levels').replaceChildren(
    ...LEVELS.map((l, i) => {
      const li = el('li', `tile ${l}${totals[i] ? '' : ' zero'}`);
      li.append(
        el('span', 'n', String(totals[i])),
        el('span', 'l', `${l[0].toUpperCase()}${l.slice(1)}`),
      );
      return li;
    }),
  );
}

function renderProjects() {
  const pick = (id) => {
    picked = picked === id ? '' : id;
    renderProjects();
    renderIssues();
  };
  projectsEl.replaceChildren(
    ...projects.map((p) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button', 'project'));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(picked === p.id));
      b.addEventListener('click', () => pick(p.id));
      const name = el('span', 'name', p.name);
      name.title = p.name;
      const total = p.counts.reduce((a, c) => a + c, 0);
      b.append(
        name,
        el('span', 'total', String(total)),
        stack(p.counts),
        el('span', 'origin', p.origin),
      );
      li.append(b);
      return li;
    }),
  );
  if (projects.length === 0) projectsEl.replaceChildren(el('li', 'none', 'No projects yet.'));
}

function renderIssues() {
  const project = projects.find((p) => p.id === picked);
  document.getElementById('pick').textContent = project ? project.name : 'All projects';
  const shown = issues
    .filter((i) => !picked || i.relationships?.scan_item?.data?.id === picked)
    .filter((i) => !onlyFix.checked || fixable(i))
    .sort(
      (a, b) =>
        LEVELS.indexOf(level(a)) - LEVELS.indexOf(level(b)) ||
        Date.parse(a.attributes.created_at) - Date.parse(b.attributes.created_at),
    );
  if (shown.length === 0) {
    list.replaceChildren(
      el('li', 'none', onlyFix.checked ? 'No fixable open issues here.' : 'No open issues here.'),
    );
    return;
  }
  list.replaceChildren(
    ...shown.map((i) => {
      const lvl = level(i);
      const li = el('li', 'issue');
      const title = el('span', 'title', String(i.attributes?.title ?? 'Issue'));
      title.title = title.textContent;
      const meta = el('span', 'meta');
      meta.append(el('span', '', KINDS[String(i.attributes?.type)] ?? 'Issue'));
      if (!picked) {
        const p = projects.find((x) => x.id === i.relationships?.scan_item?.data?.id);
        if (p) meta.append(el('span', 'where', p.name));
      }
      if (fixable(i)) meta.append(el('span', 'fix', 'Fixable'));
      li.append(
        el('span', `sev ${lvl}`, lvl),
        title,
        el('span', 'age', ago(Date.parse(i.attributes?.created_at))),
        meta,
      );
      return li;
    }),
  );
}

/** Saves today's totals ([date, critical, high, medium, low]), one reading a day, 180 days kept. */
async function remember(totals, id) {
  /** @type {any} */
  const saved = await dash.storage.get(`trend:${id}`);
  const today = new Date().toISOString().slice(0, 10);
  const past = (Array.isArray(saved) ? saved : []).filter(
    (r) => Array.isArray(r) && typeof r[0] === 'string' && r.length === 5,
  );
  const next = [...past.filter((r) => r[0] !== today), [today, ...totals]]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .slice(-KEEP);
  await dash.storage.set(`trend:${id}`, next);
  return next;
}

function drawTrend(rows) {
  const line = document.getElementById('line');
  const hot = document.getElementById('hot');
  const area = document.getElementById('area');
  const chart = document.getElementById('chart');
  const caption = document.getElementById('trend-note');
  if (rows.length < 2) {
    for (const p of [line, hot]) p.setAttribute('points', '');
    area.setAttribute('d', '');
    chart.setAttribute('aria-label', 'Not enough saved days for a trend yet');
    caption.textContent = 'The trend starts today: one reading is saved each day.';
    return;
  }
  const points = rows.map((r) => ({
    t: Date.parse(r[0]),
    all: Number(r[1]) + Number(r[2]) + Number(r[3]) + Number(r[4]),
    hot: Number(r[1]) + Number(r[2]),
  }));
  const t0 = points[0].t;
  const span = Math.max(points[points.length - 1].t - t0, 1);
  const top = Math.max(1, ...points.map((p) => p.all));
  const xy = (p, v) =>
    `${(((p.t - t0) / span) * 300).toFixed(1)},${(58 - (v / top) * 54).toFixed(1)}`;
  const pts = points.map((p) => xy(p, p.all)).join(' ');
  line.setAttribute('points', pts);
  hot.setAttribute('points', points.map((p) => xy(p, p.hot)).join(' '));
  area.setAttribute('d', `M0,60 L${pts.replaceAll(' ', ' L')} L300,60 Z`);
  const first = points[0];
  const last = points[points.length - 1];
  chart.setAttribute(
    'aria-label',
    `Open issues from ${short.format(first.t)}: ${String(first.all)} to ${String(last.all)}; critical and high ${String(first.hot)} to ${String(last.hot)}`,
  );
  caption.textContent = `Since ${short.format(first.t)}: ${String(first.all)} → ${String(last.all)} open · critical + high ${String(first.hot)} → ${String(last.hot)} (dashed)`;
}

async function load() {
  const host = HOSTS[String(dash.props.region)] ?? 'api.snyk.io';
  const api = `https://${host}/rest`;
  const wanted = String(dash.props.org ?? '').trim();
  if (wanted && !UUID.test(wanted) && !SLUG.test(wanted)) {
    note.textContent = 'Set the organization ID or slug in the pane settings';
    return;
  }
  try {
    const org = await orgId(api, wanted);
    document.getElementById('org').textContent = org.name || wanted || org.id.slice(0, 8);
    const pq = new URLSearchParams({
      version: VERSION,
      limit: '100',
      'meta.latest_issue_counts': 'true',
    });
    const iq = new URLSearchParams({ version: VERSION, status: 'open', limit: '100' });
    const [pBody, iBody] = await Promise.all([
      get(`${api}/orgs/${org.id}/projects?${pq.toString()}`, 0),
      get(`${api}/orgs/${org.id}/issues?${iq.toString()}`, 0),
    ]);
    projects = (Array.isArray(pBody?.data) ? pBody.data : [])
      .filter((p) => p && p.id)
      .map((p) => {
        const c = p.meta?.latest_issue_counts ?? {};
        return {
          id: String(p.id),
          name: String(p.attributes?.name ?? 'Project'),
          origin: String(p.attributes?.origin ?? ''),
          counts: LEVELS.map((l) => Number(c[l]) || 0),
        };
      })
      .sort((a, b) => weight(b.counts) - weight(a.counts));
    issues = (Array.isArray(iBody?.data) ? iBody.data : []).filter(
      (i) => i && i.attributes && !i.attributes.ignored,
    );
    more = Boolean(iBody?.links?.next);
    if (picked && !projects.some((p) => p.id === picked)) picked = '';
    const totals = LEVELS.map((_, i) => projects.reduce((a, p) => a + p.counts[i], 0));
    renderLevels(totals);
    renderProjects();
    renderIssues();
    drawTrend(await remember(totals, org.id));
    const fix = issues.filter(fixable).length;
    note.textContent = `${String(projects.length)} projects · ${String(issues.length)}${more ? '+' : ''} open issues loaded, ${String(fix)} fixable`;
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

onlyFix.addEventListener('change', renderIssues);
dash.refresh(3600, load);
dash.onProps(load);
