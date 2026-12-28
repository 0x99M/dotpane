// Every 10 minutes: your team's latest 20 Codemagic builds, for all apps or the picked one, and
// every 30 minutes 30 days of builds per day by outcome. For a picked app, Start build posts a new
// build of a workflow and branch after a second click. Names and workflows are read once an hour.
const API = 'https://codemagic.io/api/v3';
const AUTH = { 'x-auth-token': '{{secrets.CODEMAGIC_TOKEN}}', accept: 'application/json' };
const DONE = {
  finished: ['Finished', 'ok'],
  failed: ['Failed', 'bad'],
  timeout: ['Timed out', 'bad'],
  canceled: ['Canceled', 'off'],
  skipped: ['Skipped', 'off'],
};
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const start = /** @type {HTMLButtonElement} */ (document.getElementById('start'));
const flowSelect = /** @type {HTMLSelectElement} */ (document.getElementById('workflow'));
const branchInput = /** @type {HTMLInputElement} */ (document.getElementById('branch'));
let names = { at: 0, team: null, apps: [] };
let picked = '';
const builds = new Map();
const series = new Map();
const flows = new Map();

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

function why(err) {
  dash.log('Codemagic call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Codemagic API token in settings.';
  return err.code ? `Could not reach Codemagic (${String(err.code)}).` : String(err.message);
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
  const s0 = Date.parse(String(b?.started_at ?? ''));
  const e = Date.parse(String(b?.finished_at ?? ''));
  if (!Number.isFinite(s0) || !Number.isFinite(e) || e < s0) return '';
  const s = (e - s0) / 1000;
  return s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`;
}

function stateOf(b) {
  if (!b) return ['No builds', 'off'];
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
  const rows = (Array.isArray(apps?.data) ? apps.data : []).filter((a) => a?.id && !a.archived);
  names = { at: Date.now(), team, apps: rows };
}

const teamPath = () => `/teams/${encodeURIComponent(names.team.id)}`;
const appQuery = (id) => (id ? `&app_id=${encodeURIComponent(id)}` : '');

async function readBuilds(id, force) {
  const known = builds.get(id);
  if (!force && known && Date.now() - known.at < 600000) return;
  try {
    const data = await get(`${teamPath()}/builds?page_size=20${appQuery(id)}`);
    builds.set(id, {
      at: Date.now(),
      list: (Array.isArray(data?.data) ? data.data : []).filter((b) => b?.id),
    });
  } catch (err) {
    builds.set(id, { at: Date.now(), list: [], error: why(err) });
  }
}

/** Builds per day by outcome; a failure only hides the chart (analytics may need team admin rights). */
async function readSeries(id) {
  const known = series.get(id);
  if (known && Date.now() - known.at < 1800000) return;
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 86400000);
  try {
    const data = await get(
      `${teamPath()}/analytics/builds-by-status-over-time?period_from=${encodeURIComponent(from.toISOString())}&period_to=${encodeURIComponent(to.toISOString())}${appQuery(id)}`,
    );
    series.set(id, {
      at: Date.now(),
      days: Array.isArray(data?.data?.series) ? data.data.series : [],
    });
  } catch (err) {
    dash.log('Codemagic analytics failed:', err.code ?? err.message);
    series.set(id, { at: Date.now(), days: null });
  }
}

async function readFlows(id) {
  const known = flows.get(id);
  if (!id || (known && Date.now() - known.at < 3600000)) return;
  try {
    const data = await get(`/apps/${encodeURIComponent(id)}/workflows`);
    flows.set(id, {
      at: Date.now(),
      list: (Array.isArray(data?.data) ? data.data : []).filter((w) => w?.id),
    });
  } catch (err) {
    flows.set(id, { at: Date.now(), list: [] });
    dash.log('Codemagic workflows failed:', err.code ?? err.message);
  }
}

function chart(days) {
  const svg = document.getElementById('chart');
  const label = document.getElementById('chart-label');
  if (!days) {
    svg.replaceChildren();
    svg.setAttribute('aria-label', 'Build analytics are not available for this token');
    label.textContent = 'Builds per day: analytics are not available for this token';
    return;
  }
  const n = (d, k) => Number(d?.[k]?.count) || 0;
  const w = 300;
  const h = 60;
  const totals = days.map(
    (d) => n(d, 'finished') + n(d, 'failed') + n(d, 'canceled') + n(d, 'timeout'),
  );
  const max = Math.max(...totals, 1);
  const bw = w / Math.max(days.length, 1);
  const all = totals.reduce((a, v) => a + v, 0);
  const ok = days.reduce((a, d) => a + n(d, 'finished'), 0);
  const share = all ? Math.round((ok / all) * 100) : 0;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', `${all} builds in ${days.length} days, ${share}% finished`);
  label.textContent = `Builds per day · ${all} in ${days.length} days · ${share}% finished`;
  const bars = [];
  days.forEach((d, i) => {
    let y = h;
    for (const [k, cls] of [
      ['finished', 'bar hi'],
      ['failed', 'bar bad'],
      ['timeout', 'bar bad'],
      ['canceled', 'bar'],
    ]) {
      const bh = (n(d, k) / max) * (h - 4);
      if (bh <= 0) continue;
      y -= bh;
      const bar = document.createElementNS(SVG_NS, 'rect');
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', y.toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      bar.setAttribute('class', cls);
      bars.push(bar);
    }
  });
  svg.replaceChildren(...bars);
}

function renderDetail() {
  const app = names.apps.find((a) => a.id === picked);
  const data = builds.get(picked) ?? { list: [] };
  const [label, tone] = stateOf(data.list[0]);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = app ? String(app.name) : 'All apps';
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  chart(series.get(picked)?.days ?? null);
  const form = document.getElementById('form');
  form.hidden = !app;
  if (app) {
    const list = flows.get(app.id)?.list ?? [];
    const before = flowSelect.value;
    flowSelect.replaceChildren(
      ...list.map((w) => {
        const o = el('option', '', String(w.name ?? w.id));
        o.value = String(w.id);
        return o;
      }),
    );
    if (list.some((w) => w.id === before)) flowSelect.value = before;
    if (!branchInput.value)
      branchInput.value = String(data.list.find((b) => b.branch)?.branch ?? 'main');
    start.disabled = list.length === 0;
    start.textContent = 'Start build';
    start.dataset.armed = 'false';
  }
  const box = document.getElementById('builds');
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (data.list.length === 0) return box.replaceChildren(el('li', 'msg', 'No builds yet.'));
  const appName = (id) => String(names.apps.find((a) => a.id === id)?.name ?? '');
  box.replaceChildren(
    ...data.list.map((b) => {
      const [l, t] = stateOf(b);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = t;
      li.append(
        dot,
        el(
          'span',
          'name',
          String(b.commit?.message ?? '').split('\n')[0] || String(b.workflow?.name ?? 'Build'),
        ),
        el('span', 'side', ago(b.created_at)),
        el(
          'span',
          'sub',
          [
            l,
            app ? '' : appName(b.app_id),
            String(b.workflow?.name ?? ''),
            b.pull_request?.number
              ? `PR #${b.pull_request.number}`
              : String(b.tag ?? b.branch ?? ''),
            took(b),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

function render() {
  document.getElementById('summary').textContent = [
    String(names.team?.name ?? ''),
    `${names.apps.length} ${names.apps.length === 1 ? 'app' : 'apps'}`,
  ]
    .filter(Boolean)
    .join(' · ');
  picker.replaceChildren(
    ...[{ id: '', name: 'All apps' }, ...names.apps].map((a) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(a.id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = builds.has(a.id) ? stateOf(builds.get(a.id).list[0])[1] : 'off';
      button.append(dot, el('span', 'name', String(a.name ?? a.id)), el('span', 'side', ''));
      button.addEventListener('click', async () => {
        picked = a.id;
        branchInput.value = '';
        note.textContent = '';
        render();
        await Promise.all([readBuilds(a.id, false), readSeries(a.id), readFlows(a.id)]);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

start.addEventListener('click', async () => {
  const app = names.apps.find((a) => a.id === picked);
  const workflow = flowSelect.value;
  const branch = branchInput.value.trim();
  if (!app || !workflow || !branch) return;
  if (start.dataset.armed !== 'true') {
    start.dataset.armed = 'true';
    start.textContent = `Click again to build ${branch}`;
    return;
  }
  start.disabled = true;
  start.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/apps/${encodeURIComponent(app.id)}/builds`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ workflow_id: workflow, branch }),
    });
    note.textContent = res.ok
      ? `Build of ${branch} queued for ${String(app.name)}.`
      : res.status === 402
        ? 'Codemagic answered 402: no build minutes left on this team.'
        : `Codemagic answered ${res.status}. Check the workflow and branch.`;
    if (res.ok) await readBuilds(app.id, true);
  } catch (err) {
    note.textContent = why(err);
  }
  render();
});

async function load() {
  msg.hidden = true;
  try {
    await readNames();
    const wanted = String(dash.props.app ?? '')
      .trim()
      .toLowerCase();
    const named = names.apps.find((a) => String(a.name ?? '').toLowerCase() === wanted);
    if (named && !builds.has(named.id)) picked = named.id;
    if (picked && !names.apps.some((a) => a.id === picked)) picked = '';
    await Promise.all([readBuilds(picked, true), readSeries(picked), readFlows(picked)]);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
