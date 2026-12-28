// Every 10 minutes: the last 15 builds of a Bitrise app with status, workflow, branch and duration.
// With no app set, the most recently built app is used. The app list is read once an hour.
const API = 'https://api.bitrise.io/v0.1';
const AUTH = { authorization: '{{secrets.BITRISE_TOKEN}}', accept: 'application/json' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let apps = { at: 0, rows: [] };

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
  const start = Date.parse(String(b?.started_on_worker_at ?? ''));
  const end = Date.parse(String(b?.finished_at ?? ''));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '';
  const s = (end - start) / 1000;
  return s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`;
}

/** Bitrise status codes: 0 running, 1 success, 2 failed, 3 and 4 aborted. */
function stateOf(b) {
  if (b.status === 1) return ['Success', 'ok'];
  if (b.status === 2) return ['Failed', 'bad'];
  if (b.status === 3 || b.status === 4) return ['Aborted', 'off'];
  if (b.is_on_hold) return ['On hold', 'warn'];
  return [b.started_on_worker_at ? 'Running' : 'Queued', 'warn'];
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`Bitrise answered ${res.status}. Check the access token.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function findApp(title) {
  if (Date.now() - apps.at > 3600000 || apps.rows.length === 0) {
    const data = await get('/apps?sort_by=last_build_at&limit=50');
    apps = {
      at: Date.now(),
      rows: (Array.isArray(data?.data) ? data.data : []).filter((a) => a?.slug),
    };
  }
  const wanted = title.toLowerCase();
  const app = wanted
    ? apps.rows.find((a) => String(a.title ?? '').toLowerCase() === wanted || a.slug === title)
    : apps.rows.find((a) => !a.is_disabled);
  if (!app)
    throw new Error(title ? `No app called ${title} for this token.` : 'This token sees no apps.');
  return app;
}

function render(app, builds) {
  const failed = builds.filter((b) => b.status === 2).length;
  document.getElementById('summary').textContent = [
    String(app.title ?? app.slug),
    String(app.project_type ?? '').replace(/-/gu, ' '),
    failed ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (builds.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No builds for this app yet.'));
  list.replaceChildren(
    ...builds.map((b) => {
      const [label, tone] = stateOf(b);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        el('span', 'name', `#${Number(b.build_number) || 0} ${String(b.triggered_workflow ?? '')}`),
        el('span', 'side', `${label} · ${ago(b.triggered_at)}`),
        el(
          'span',
          'sub',
          [
            b.pull_request_id ? `PR #${b.pull_request_id}` : String(b.branch ?? b.tag ?? ''),
            String(b.commit_message ?? '').split('\n')[0],
            took(b),
            b.abort_reason ? String(b.abort_reason) : '',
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
    const app = await findApp(String(dash.props.app ?? '').trim());
    const data = await get(`/apps/${encodeURIComponent(app.slug)}/builds?limit=15`);
    render(
      app,
      (Array.isArray(data?.data) ? data.data : []).filter((b) => b?.slug),
    );
  } catch (err) {
    dash.log('Bitrise call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Bitrise access token in settings.');
    show(err.code ? `Could not reach Bitrise (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
