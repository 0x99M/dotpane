// Buildkite over the 100 newest builds of an organization, read every 5 minutes: per pipeline the
// pass rate, median build time and a bar per build; failed builds can be rebuilt (PUT, confirmed).
const flows = document.getElementById('flows');
const failedList = document.getElementById('failed');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const SLUG = /^[a-z0-9][a-z0-9-]*$/u;
const API = 'https://api.buildkite.com/v2';
const HEADERS = { authorization: 'Bearer {{secrets.BUILDKITE_TOKEN}}' };
const FAILED = new Set(['failed', 'failing']);
let firstOrg = '';
let org = '';
/** @type {any[]} */
let builds = [];
/** Build keys ("slug#number") that were rebuilt from this pane. */
const rebuilt = new Set();
let confirm = '';

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '–';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${String(s)}s`;
  const m = Math.floor(s / 60);
  return m < 60
    ? `${String(m)}m ${String(s % 60)}s`
    : `${String(Math.floor(m / 60))}h ${String(m % 60)}m`;
}

function median(values) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function problem(status) {
  if (status === 401) return 'Buildkite answered 401 — check the token';
  if (status === 403) return 'Buildkite answered 403 — the token is missing a scope';
  if (status === 404) return 'Buildkite answered 404 — check the organization slug';
  if (status === 429) return 'Buildkite answered 429 — too many calls, trying again later';
  return `Buildkite answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Buildkite token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Buildkite took too long to answer';
    default:
      return err?.code
        ? `Could not reach Buildkite (${String(err.code)})`
        : 'Could not read Buildkite’s answer';
  }
}

function kind(b) {
  if (b.state === 'passed') return 'success';
  if (FAILED.has(b.state)) return 'failure';
  return b.state === 'running' ? 'running' : 'other';
}

function took(b) {
  const start = Date.parse(b.started_at);
  if (b.finished_at) return Date.parse(b.finished_at) - start;
  return b.state === 'running' ? Date.now() - start : NaN;
}

function buildBars(list, name, slots) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 28');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const times = list.map((b) => (Number.isFinite(took(b)) ? Math.max(took(b), 0) : 0));
  const high = Math.max(...times, 1);
  const width = 100 / Math.max(slots, 12);
  list.forEach((b, i) => {
    const h = Math.max((times[i] / high) * 26, 2);
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('x', (i * width + 0.4).toFixed(2));
    rect.setAttribute('y', (28 - h).toFixed(2));
    rect.setAttribute('width', Math.max(width - 0.8, 0.4).toFixed(2));
    rect.setAttribute('height', h.toFixed(2));
    rect.setAttribute('class', kind(b));
    svg.append(rect);
  });
  const failed = list.filter((b) => kind(b) === 'failure').length;
  svg.setAttribute(
    'aria-label',
    `${name}: ${String(list.length)} builds, ${String(failed)} failed, longest ${duration(high)}`,
  );
  return svg;
}

function renderFlows() {
  /** @type {Map<string, any[]>} */
  const bySlug = new Map();
  for (const b of builds) {
    const key = String(b.pipeline?.slug ?? '');
    if (key) bySlug.set(key, [...(bySlug.get(key) ?? []), b]);
  }
  const slots = Math.max(...[...bySlug.values()].map((l) => l.length), 1);
  flows.replaceChildren(
    ...[...bySlug].map(([slug, list]) => {
      const name = String(list[0].pipeline?.name ?? slug);
      const finished = list.filter((b) => b.state === 'passed' || FAILED.has(b.state));
      const passed = finished.filter((b) => b.state === 'passed').length;
      const rate = finished.length ? Math.round((passed / finished.length) * 100) : NaN;
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.dataset.dashPrivate = '';
      label.className = 'wf';
      label.textContent = name;
      label.title = name;
      const rateEl = document.createElement('span');
      rateEl.className = `rate${rate < 80 ? ' low' : ''}`;
      rateEl.textContent = Number.isFinite(rate) ? `${String(rate)}%` : '–';
      const med = document.createElement('span');
      med.className = 'median';
      med.textContent = duration(
        median(list.filter((b) => b.finished_at && b.started_at).map((b) => took(b))),
      );
      li.append(label, rateEl, med, buildBars([...list].reverse(), name, slots));
      return li;
    }),
  );
  if (bySlug.size === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No builds yet.';
    flows.replaceChildren(li);
  }
}

function actionsFor(b) {
  const key = `${String(b.pipeline?.slug)}#${String(b.number)}`;
  const box = document.createElement('span');
  box.className = 'actions';
  const make = (text, go, onClick) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    if (go) button.className = 'go';
    button.addEventListener('click', onClick);
    return button;
  };
  if (rebuilt.has(key)) {
    box.textContent = 'Rebuilt';
    return box;
  }
  if (confirm !== key) {
    const button = make('Rebuild', false, () => {
      confirm = key;
      renderFailed();
    });
    button.setAttribute(
      'aria-label',
      `Rebuild ${String(b.pipeline?.name ?? '')} #${String(b.number)}`,
    );
    box.append(button);
    return box;
  }
  box.append(
    make('Rebuild', true, () => rebuild(b, key)),
    make('Cancel', false, () => {
      confirm = '';
      renderFailed();
    }),
  );
  return box;
}

async function rebuild(b, key) {
  confirm = '';
  const slug = String(b.pipeline?.slug ?? '');
  const number = Number(b.number);
  if (!SLUG.test(slug) || !Number.isInteger(number)) return;
  for (const button of failedList.querySelectorAll('button')) button.disabled = true;
  try {
    const res = await dash.fetch(
      `${API}/organizations/${org}/pipelines/${slug}/builds/${String(number)}/rebuild`,
      { method: 'PUT', headers: HEADERS },
    );
    if (res.ok) {
      /** @type {any} */
      const next = await res.json().catch(() => ({}));
      rebuilt.add(key);
      note.textContent = `Rebuild started${Number.isFinite(Number(next?.number)) ? ` as #${String(next.number)}` : ''}`;
    } else note.textContent = problem(res.status);
  } catch (err) {
    note.textContent = failure(err);
  }
  renderFailed();
}

function renderFailed() {
  const failed = builds.filter((b) => FAILED.has(b.state)).slice(0, 10);
  document.getElementById('failed-title').textContent = `Failed builds · ${String(failed.length)}`;
  if (failed.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No failed builds in the last 100.';
    failedList.replaceChildren(li);
    return;
  }
  failedList.replaceChildren(
    ...failed.map((b) => {
      const li = document.createElement('li');
      const title = document.createElement('span');
      title.dataset.dashPrivate = '';
      title.className = 'title';
      title.textContent = `${String(b.pipeline?.name ?? '')} · ${String(b.message ?? '').split('\n')[0]}`;
      title.title = title.textContent;
      const detail = document.createElement('span');
      detail.dataset.dashPrivate = '';
      detail.className = 'detail';
      detail.textContent = [
        String(b.branch ?? ''),
        `#${String(b.number)}`,
        ago(Date.parse(b.created_at)),
      ]
        .filter(Boolean)
        .join(' · ');
      li.append(title, actionsFor(b), detail);
      return li;
    }),
  );
}

async function orgSlug() {
  const set = String(dash.props.org ?? '').trim();
  if (set) return set;
  if (firstOrg) return firstOrg;
  const res = await dash.fetch(`${API}/organizations`, { headers: HEADERS, cache: 3600 });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const orgs = await res.json();
  firstOrg = String((Array.isArray(orgs) ? orgs[0]?.slug : '') ?? '');
  return firstOrg;
}

async function load() {
  const only = (Array.isArray(dash.props.pipelines) ? dash.props.pipelines : [])
    .map((s) => String(s).trim())
    .filter((s) => SLUG.test(s));
  const branch = String(dash.props.branch ?? '').trim();
  try {
    org = await orgSlug();
    if (!SLUG.test(org)) {
      note.textContent = org
        ? 'Check the organization slug in the pane settings'
        : 'Your token belongs to no organization';
      return;
    }
    document.getElementById('project').textContent = org;
    const q = new URLSearchParams({ per_page: '100', exclude_jobs: 'true' });
    if (branch) q.set('branch', branch);
    const res = await dash.fetch(`${API}/organizations/${org}/builds?${q.toString()}`, {
      headers: HEADERS,
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    builds = (Array.isArray(body) ? body : []).filter(
      (b) =>
        b &&
        Number.isFinite(Number(b.number)) &&
        (only.length === 0 || only.includes(String(b.pipeline?.slug ?? ''))),
    );
    const finished = builds.filter((b) => b.state === 'passed' || FAILED.has(b.state));
    const passed = finished.filter((b) => b.state === 'passed').length;
    const running = builds.filter((b) => b.state === 'running').length;
    const blocked = builds.filter((b) => b.state === 'blocked').length;
    document.getElementById('summary').textContent = [
      `${String(builds.length)} builds`,
      finished.length ? `${String(Math.round((passed / finished.length) * 100))}% passed` : '',
      running ? `${String(running)} running` : '',
      blocked ? `${String(blocked)} blocked` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    note.textContent = '';
    renderFlows();
    renderFailed();
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
