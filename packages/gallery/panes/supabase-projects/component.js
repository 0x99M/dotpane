// Asks the Supabase Management API every 5 minutes for your projects and lists each with its
// status (healthy, paused, coming up, failing), region and Postgres version.
const STATUS = {
  ACTIVE_HEALTHY: ['Healthy', 'ok'],
  ACTIVE_UNHEALTHY: ['Unhealthy', 'bad'],
  INACTIVE: ['Paused', 'off'],
  COMING_UP: ['Coming up', 'warn'],
  GOING_DOWN: ['Going down', 'warn'],
  PAUSING: ['Pausing', 'warn'],
  RESTORING: ['Restoring', 'warn'],
  RESTARTING: ['Restarting', 'warn'],
  UPGRADING: ['Upgrading', 'warn'],
  RESIZING: ['Resizing', 'warn'],
  PROMOTING: ['Promoting', 'warn'],
  INIT_FAILED: ['Setup failed', 'bad'],
  RESTORE_FAILED: ['Restore failed', 'bad'],
  PAUSE_FAILED: ['Pause failed', 'bad'],
  REMOVED: ['Removed', 'off'],
  UNKNOWN: ['Unknown', 'off'],
};
const RANK = { bad: 0, warn: 1, ok: 2, off: 3 };

const list = document.getElementById('list');
const msg = document.getElementById('msg');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const statusOf = (p) => STATUS[p?.status] ?? [String(p?.status ?? 'Unknown'), 'off'];

function render(projects) {
  const healthy = projects.filter((p) => p.status === 'ACTIVE_HEALTHY').length;
  const paused = projects.filter((p) => p.status === 'INACTIVE').length;
  document.getElementById('summary').textContent = [
    `${healthy} of ${projects.length} healthy`,
    paused ? `${paused} paused` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (projects.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No projects on this account.'));
  projects.sort(
    (a, b) =>
      RANK[statusOf(a)[1]] - RANK[statusOf(b)[1]] || String(a.name).localeCompare(String(b.name)),
  );
  list.replaceChildren(
    ...projects.map((p) => {
      const [label, tone] = statusOf(p);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(p.name ?? p.ref ?? 'Project'))),
        el('span', 'side', label),
      );
      const version = String(p.database?.version ?? '').split('.')[0];
      const created = Date.parse(String(p.created_at ?? ''));
      const parts = [
        String(p.region ?? ''),
        version ? `Postgres ${version}` : '',
        String(p.organization_slug ?? ''),
        Number.isFinite(created)
          ? `since ${new Date(created).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`
          : '',
      ];
      li.append(priv(el('span', 'sub', parts.filter(Boolean).join(' · '))));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://api.supabase.com/v1/projects', {
      headers: { authorization: 'Bearer {{secrets.SUPABASE_TOKEN}}' },
    });
    if (!res.ok) return show(`Supabase answered ${res.status}. Check the access token.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data) ? data : []).filter((p) => p && (p.ref || p.id)));
  } catch (err) {
    dash.log('Supabase call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Supabase access token in settings.');
    show(`Could not reach Supabase (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
