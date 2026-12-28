// Every 10 minutes: the latest 15 Codemagic builds of your team, optionally for one app, with
// status, workflow, branch, duration and artifacts. Team and app names are read once an hour.
const API = 'https://codemagic.io/api/v3';
const AUTH = { 'x-auth-token': '{{secrets.CODEMAGIC_TOKEN}}', accept: 'application/json' };
const DONE = {
  finished: ['Finished', 'ok'],
  failed: ['Failed', 'bad'],
  timeout: ['Timed out', 'bad'],
  canceled: ['Canceled', 'off'],
  skipped: ['Skipped', 'off'],
};
const SHIPPABLE = ['ipa', 'apk', 'aab', 'app', 'msix', 'pkg', 'snap', 'linux_app', 'windows_exe'];

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let names = { at: 0, team: null, apps: new Map() };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name', 'sub'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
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

function took(b) {
  const start = Date.parse(String(b?.started_at ?? ''));
  const end = Date.parse(String(b?.finished_at ?? ''));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '';
  const s = (end - start) / 1000;
  return s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`;
}

function stateOf(b) {
  if (DONE[b.status]) return DONE[b.status];
  const s = String(b.status ?? 'queued');
  return [`${s[0].toUpperCase()}${s.slice(1)}`, 'warn'];
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`Codemagic answered ${res.status}. Check the API token.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function readNames() {
  if (names.team && Date.now() - names.at < 3600000) return;
  const [teams, apps] = await Promise.all([
    get('/user/teams?page_size=100'),
    get('/user/apps?page_size=100'),
  ]);
  const team = (Array.isArray(teams?.data) ? teams.data : []).find((t) => t?.id);
  if (!team) throw new Error('This token belongs to no team.');
  const map = new Map();
  for (const a of Array.isArray(apps?.data) ? apps.data : []) if (a?.id) map.set(a.id, a);
  names = { at: Date.now(), team, apps: map };
}

function render(builds, appName) {
  const failed = builds.filter((b) => stateOf(b)[1] === 'bad').length;
  document.getElementById('summary').textContent = [
    appName || String(names.team?.name ?? ''),
    failed ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (builds.length === 0) return list.replaceChildren(el('li', 'msg', 'No builds yet.'));
  list.replaceChildren(
    ...builds.map((b) => {
      const [label, tone] = stateOf(b);
      const shipped = (Array.isArray(b.artifacts) ? b.artifacts : [])
        .filter((a) => SHIPPABLE.includes(a?.type))
        .map((a) => String(a.type).toUpperCase());
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        el(
          'span',
          'name',
          [
            appName ? '' : String(names.apps.get(b.app_id)?.name ?? ''),
            String(b.workflow?.name ?? b.workflow?.id ?? ''),
          ]
            .filter(Boolean)
            .join(' · ') || `Build ${Number(b.index) || ''}`,
        ),
        el('span', 'side', `${label} · ${ago(b.created_at)}`),
        el(
          'span',
          'sub',
          [
            Number(b.index) ? `#${b.index}` : '',
            b.pull_request?.number
              ? `PR #${b.pull_request.number}`
              : String(b.tag ?? b.branch ?? ''),
            String(b.commit?.message ?? '').split('\n')[0],
            took(b),
            [...new Set(shipped)].join(', '),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    await readNames();
    const wanted = String(dash.props.app ?? '')
      .trim()
      .toLowerCase();
    const app = wanted
      ? [...names.apps.values()].find((a) => String(a.name ?? '').toLowerCase() === wanted)
      : null;
    if (wanted && !app) return show(`No app called ${String(dash.props.app)} for this token.`);
    const query = `page_size=15${app ? `&app_id=${encodeURIComponent(app.id)}` : ''}`;
    const data = await get(`/teams/${encodeURIComponent(names.team.id)}/builds?${query}`);
    render(
      (Array.isArray(data?.data) ? data.data : []).filter((b) => b?.id),
      app ? String(app.name) : '',
    );
  } catch (err) {
    dash.log('Codemagic call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Codemagic API token in settings.');
    show(err.code ? `Could not reach Codemagic (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
