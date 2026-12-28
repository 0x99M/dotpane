// Every 10 minutes: open incidents from incident.io, counted by severity (severities hourly); every
// 20 minutes the picked incident's timeline of updates and its follow-ups.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://api.incident.io';
const AUTH = { authorization: 'Bearer {{secrets.INCIDENT_IO_KEY}}' };
const OPEN =
  '/v2/incidents?page_size=50' +
  '&status_category%5Bone_of%5D=triage&status_category%5Bone_of%5D=live&status_category%5Bone_of%5D=paused' +
  '&mode%5Bone_of%5D=standard&mode%5Bone_of%5D=retrospective';
const CATEGORY = { triage: 'warn', live: 'bad', paused: 'info', learning: 'ok', closed: 'ok' };
const FOLLOW = {
  outstanding: ['Open', 'warn'],
  completed: ['Done', 'ok'],
  not_doing: ['Not doing', 'off'],
  deleted: ['Deleted', 'off'],
};

const picker = document.getElementById('picker');
const rows = document.getElementById('rows');
const msg = document.getElementById('msg');
let incidents = [];
let severities = [];
let severitiesAt = 0;
let picked = '';
let tab = 'timeline';
const detail = new Map();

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

function why(err) {
  dash.log('incident.io call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your incident.io API key in settings.';
  return err.code ? `Could not reach incident.io (${String(err.code)}).` : String(err.message);
}

function ago(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function open(value) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(String(value ?? ''))) / 60000));
  if (!Number.isFinite(m)) return '';
  if (m < 60) return `open ${m} min`;
  if (m < 2880) return `open ${Math.floor(m / 60)} h ${m % 60} min`;
  return `open ${Math.floor(m / 1440)} d`;
}

/** Tone of a severity by its rank among all the organisation's severities. */
function sevTone(sev) {
  const ranks = (
    severities.length ? severities : incidents.map((i) => i.severity).filter(Boolean)
  ).map((s) => Number(s.rank) || 0);
  const top = Math.max(...ranks, 1);
  const rank = Number(sev?.rank) || 0;
  return rank >= top ? 'bad' : rank >= top - 1 && top > 1 ? 'warn' : 'info';
}

function lead(i) {
  const roles = Array.isArray(i.incident_role_assignments) ? i.incident_role_assignments : [];
  const found = roles.find((r) => r?.role?.role_type === 'lead' && r.assignee);
  return found ? String(found.assignee.name ?? '') : '';
}

const who = (u) =>
  String(u?.user?.name ?? u?.workflow?.name ?? u?.api_key?.name ?? u?.alert?.title ?? 'someone');

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (!res.ok)
    throw new Error(`incident.io answered ${res.status}. Check the API key's permissions.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function loadSeverities() {
  if (Date.now() - severitiesAt < 3600000) return;
  severitiesAt = Date.now();
  try {
    const data = await get('/v1/severities', 3600);
    severities = (Array.isArray(data.severities) ? data.severities : []).filter(Boolean);
    severities.sort((a, b) => (Number(b.rank) || 0) - (Number(a.rank) || 0));
  } catch (err) {
    dash.log(why(err));
  }
}

async function loadDetail(id, force) {
  const known = detail.get(id);
  if (!force && known && Date.now() - known.at < 1200000) return;
  const q = `incident_id=${encodeURIComponent(id)}&page_size=50`;
  const [updates, follow] = await Promise.allSettled([
    get(`/v2/incident_updates?${q}`),
    get(`/v3/follow_ups?${q}`),
  ]);
  const err = (r) =>
    r.status === 'rejected' ? (r.reason.code ? why(r.reason) : String(r.reason.message)) : '';
  detail.set(id, {
    at: Date.now(),
    updates:
      updates.status === 'fulfilled' ? (updates.value.incident_updates ?? []).filter(Boolean) : [],
    follow: follow.status === 'fulfilled' ? (follow.value.follow_ups ?? []).filter(Boolean) : [],
    updatesError: err(updates),
    followError: err(follow),
  });
}

function severityStrip() {
  const box = document.getElementById('severities');
  const list = severities.length
    ? severities
    : [
        ...new Map(
          incidents.filter((i) => i.severity).map((i) => [i.severity.id, i.severity]),
        ).values(),
      ];
  box.replaceChildren(
    ...list.map((s) => {
      const n = incidents.filter((i) => i.severity?.id === s.id).length;
      const chip = el('span', 'chip', `${String(s.name)} ${n}`);
      if (n) chip.dataset.tone = sevTone(s);
      chip.title = String(s.description ?? '').replace(/\*/gu, '');
      return chip;
    }),
  );
}

function timelineRows(d) {
  if (d?.updatesError) return [el('li', 'msg', d.updatesError)];
  if (!d?.updates.length) return [el('li', 'msg', 'No updates yet.')];
  const list = [...d.updates].sort((a, b) =>
    String(b.created_at).localeCompare(String(a.created_at)),
  );
  return list.map((u, i) => {
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = CATEGORY[u.new_incident_status?.category] ?? 'off';
    const older = list[i + 1];
    const changes = [];
    if (u.new_incident_status?.name && u.new_incident_status.id !== older?.new_incident_status?.id)
      changes.push(`→ ${String(u.new_incident_status.name)}`);
    if (u.new_severity?.name && u.new_severity.id !== older?.new_severity?.id)
      changes.push(`→ ${String(u.new_severity.name)}`);
    li.append(
      dot,
      priv(el('span', 'name wrap', String(u.message || 'Status update'))),
      el('span', 'side', ago(u.created_at)),
      priv(el('span', 'sub', [who(u.updater), ...changes].join(' · '))),
    );
    return li;
  });
}

function followRows(d) {
  if (d?.followError) return [el('li', 'msg', d.followError)];
  if (!d?.follow.length) return [el('li', 'msg', 'No follow-ups yet.')];
  const order = { outstanding: 0, completed: 1, not_doing: 2, deleted: 3 };
  const list = d.follow
    .filter((f) => f.status !== 'deleted')
    .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  return list.map((f) => {
    const [label, tone] = FOLLOW[f.status] ?? [String(f.status ?? ''), 'off'];
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = tone;
    li.append(
      dot,
      priv(el('span', 'name wrap', String(f.title ?? 'Follow-up'))),
      el('span', 'side', label),
      el(
        'span',
        'sub',
        [
          f.assignee?.name ? String(f.assignee.name) : 'unassigned',
          f.priority?.name ? `${String(f.priority.name)} priority` : '',
          f.external_issue_reference?.issue_name
            ? String(f.external_issue_reference.issue_name)
            : '',
          f.completed_at ? `done ${ago(f.completed_at)}` : `added ${ago(f.created_at)}`,
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    return li;
  });
}

function renderDetail() {
  const i = incidents.find((x) => x.id === picked);
  if (!i) return;
  document.getElementById('dot').dataset.tone = CATEGORY[i.incident_status?.category] ?? 'off';
  document.getElementById('name').textContent =
    `${String(i.reference ?? '')} ${String(i.name ?? '')}`.trim();
  const state = document.getElementById('state');
  state.textContent = String(i.incident_status?.name ?? '');
  state.dataset.tone = CATEGORY[i.incident_status?.category] ?? 'off';
  const l = lead(i);
  document.getElementById('meta').textContent = [
    i.severity?.name ? String(i.severity.name) : 'no severity',
    open(i.created_at),
    l ? `lead ${l}` : 'no lead yet',
    i.incident_type?.name ? String(i.incident_type.name) : '',
    i.slack_channel_name ? `#${String(i.slack_channel_name)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const about = document.getElementById('about');
  about.replaceChildren(String(i.summary ?? '').replace(/\*\*/gu, ''));
  if (typeof i.permalink === 'string' && i.permalink.startsWith('https://')) {
    const a = el('a', '', 'Open in incident.io');
    a.href = i.permalink;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    about.append(about.textContent ? ' ' : '', a);
  }
  const d = detail.get(picked);
  const outstanding = (d?.follow ?? []).filter((f) => f.status === 'outstanding').length;
  document.getElementById('fu-tab').textContent = outstanding
    ? `Follow-ups · ${outstanding} open`
    : 'Follow-ups';
  rows.replaceChildren(...(tab === 'timeline' ? timelineRows(d) : followRows(d)));
}

function render() {
  const live = incidents.filter((i) => i.incident_status?.category === 'live').length;
  document.getElementById('summary').textContent = incidents.length
    ? `${incidents.length} open · ${live} active`
    : 'All clear';
  severityStrip();
  if (incidents.length === 0) {
    picker.replaceChildren();
    document.getElementById('name').textContent = 'No open incidents. Nothing is on fire.';
    rows.replaceChildren();
    return;
  }
  picker.replaceChildren(
    ...incidents.map((i) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(i.id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = CATEGORY[i.incident_status?.category] ?? 'off';
      button.append(
        dot,
        priv(el('span', 'name', `${String(i.reference ?? '')} ${String(i.name ?? '')}`.trim())),
        el('span', 'side', String(i.severity?.name ?? '')),
      );
      button.addEventListener('click', async () => {
        picked = i.id;
        render();
        await loadDetail(i.id, false);
        renderDetail();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

for (const button of document.querySelectorAll('[data-tab]'))
  button.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'timeline';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b === button));
    renderDetail();
  });

async function load() {
  msg.hidden = true;
  try {
    const [data] = await Promise.all([get(OPEN), loadSeverities()]);
    incidents = (Array.isArray(data.incidents) ? data.incidents : []).filter((i) => i && i.id);
    incidents.sort(
      (a, b) =>
        (Number(b.severity?.rank) || 0) - (Number(a.severity?.rank) || 0) ||
        String(a.created_at).localeCompare(String(b.created_at)),
    );
    if (!incidents.some((i) => i.id === picked)) picked = incidents[0]?.id ?? '';
    if (picked) await loadDetail(picked, false);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
