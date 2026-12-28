// Every 10 minutes: your Bitrise apps and the last 30 builds of the picked one, filtered by
// workflow, with success rate and a chart of build times. Rebuild and Abort post to the API after
// a second click. Workflows are read once an hour.
const API = 'https://api.bitrise.io/v0.1';
const AUTH = { authorization: '{{secrets.BITRISE_TOKEN}}', accept: 'application/json' };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const buttons = {
  rebuild: /** @type {HTMLButtonElement} */ (document.getElementById('rebuild')),
  abort: /** @type {HTMLButtonElement} */ (document.getElementById('abort')),
};
let apps = [];
let picked = '';
let workflow = '';
const history = new Map();
const workflows = new Map();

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
  dash.log('Bitrise call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Bitrise access token in settings.';
  return err.code ? `Could not reach Bitrise (${String(err.code)}).` : String(err.message);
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
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? (end - start) / 1000
    : null;
}

const span = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);

function stateOf(b) {
  if (!b) return ['No builds', 'off'];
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

async function loadHistory(slug, force) {
  const key = `${slug}|${workflow}`;
  const known = history.get(key);
  if (!force && known && Date.now() - known.at < 600000) return;
  const app = encodeURIComponent(slug);
  try {
    const flows = workflows.get(slug);
    const [data, wf] = await Promise.all([
      get(
        `/apps/${app}/builds?limit=30${workflow ? `&workflow=${encodeURIComponent(workflow)}` : ''}`,
      ),
      flows && Date.now() - flows.at < 3600000 ? null : get(`/apps/${app}/build-workflows`),
    ]);
    if (wf)
      workflows.set(slug, {
        at: Date.now(),
        names: Array.isArray(wf?.data) ? wf.data.map(String) : [],
      });
    history.set(key, {
      at: Date.now(),
      list: (Array.isArray(data?.data) ? data.data : []).filter((b) => b?.slug),
    });
  } catch (err) {
    history.set(key, { at: Date.now(), list: [], error: why(err) });
  }
}

function chart(list) {
  const svg = document.getElementById('chart');
  const rows = list.filter((b) => took(b) !== null).reverse();
  const w = 300;
  const h = 60;
  const max = Math.max(...rows.map((b) => took(b)), 1);
  const bw = w / Math.max(rows.length, 1);
  const done = list.filter((b) => b.status === 1 || b.status === 2);
  const rate = done.length
    ? Math.round((done.filter((b) => b.status === 1).length / done.length) * 100)
    : null;
  const avg = rows.length ? rows.reduce((a, b) => a + took(b), 0) / rows.length : 0;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute(
    'aria-label',
    rows.length
      ? `Duration of the last ${rows.length} builds, average ${span(avg)}`
      : 'No finished builds',
  );
  document.getElementById('chart-label').textContent = rows.length
    ? [`Build time · average ${span(avg)}`, rate !== null ? `${rate}% succeeded` : '']
        .filter(Boolean)
        .join(' · ')
    : 'Build time: no finished builds';
  svg.replaceChildren(
    ...rows.map((b, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const bh = Math.max((took(b) / max) * (h - 4), 2);
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', (h - bh).toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      bar.setAttribute(
        'class',
        b.status === 2 ? 'bar bad' : i === rows.length - 1 ? 'bar hi' : 'bar',
      );
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `#${b.build_number} ${stateOf(b)[0]} · ${span(took(b))}`;
      bar.append(title);
      return bar;
    }),
  );
}

function renderDetail() {
  const app = apps.find((a) => a.slug === picked);
  if (!app) return;
  const data = history.get(`${app.slug}|${workflow}`) ?? { list: [] };
  const latest = data.list[0];
  const [label, tone] = stateOf(latest);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(app.title ?? app.slug);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  document.getElementById('specs').textContent = [
    String(app.project_type ?? '').replace(/-/gu, ' '),
    app.repo_owner && app.repo_slug ? `${String(app.repo_owner)}/${String(app.repo_slug)}` : '',
    app.owner?.name ? `owner ${String(app.owner.name)}` : '',
    latest?.stack_identifier ? String(latest.stack_identifier) : '',
    latest?.machine_type_id ? String(latest.machine_type_id) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const names = workflows.get(app.slug)?.names ?? [];
  const tabs = document.getElementById('tabs');
  tabs.replaceChildren(
    ...['', ...names].map((name) => {
      const b = el('button', '', name || 'All workflows');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(name === workflow));
      b.addEventListener('click', async () => {
        workflow = name;
        render();
        await loadHistory(app.slug, false);
        render();
      });
      return b;
    }),
  );
  const running = data.list.find((b) => b.status === 0);
  const finished = data.list.find((b) => b.status !== 0 && b.rebuildable !== false);
  buttons.abort.disabled = !running;
  buttons.rebuild.disabled = !finished;
  buttons.abort.textContent = running ? `Abort #${running.build_number}` : 'Abort';
  buttons.rebuild.textContent = finished ? `Rebuild #${finished.build_number}` : 'Rebuild';
  for (const b of Object.values(buttons)) b.dataset.armed = 'false';
  chart(data.list);
  const box = document.getElementById('builds');
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (data.list.length === 0) return box.replaceChildren(el('li', 'msg', 'No builds yet.'));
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
          `#${Number(b.build_number) || 0} ${String(b.commit_message ?? '').split('\n')[0]}`,
        ),
        el('span', 'side', ago(b.triggered_at)),
        el(
          'span',
          'sub',
          [
            l,
            String(b.triggered_workflow ?? ''),
            b.pull_request_id ? `PR #${b.pull_request_id}` : String(b.branch ?? b.tag ?? ''),
            took(b) !== null ? span(took(b)) : '',
            Number(b.credit_cost) ? `${b.credit_cost} credits` : '',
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
  document.getElementById('summary').textContent =
    `${apps.length} ${apps.length === 1 ? 'app' : 'apps'}`;
  if (apps.length === 0) {
    document.getElementById('name').textContent = 'No apps for this token';
    for (const b of Object.values(buttons)) b.hidden = true;
    return;
  }
  picker.replaceChildren(
    ...apps.map((a) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(a.slug === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = a.is_disabled ? 'off' : stateOf(history.get(`${a.slug}|`)?.list?.[0])[1];
      button.append(
        dot,
        el('span', 'name', String(a.title ?? a.slug)),
        el('span', 'side', String(a.project_type ?? '').replace(/-/gu, ' ')),
      );
      button.addEventListener('click', async () => {
        picked = a.slug;
        workflow = '';
        note.textContent = '';
        render();
        await loadHistory(a.slug, false);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function act(kind) {
  const list = history.get(`${picked}|${workflow}`)?.list ?? [];
  const build =
    kind === 'abort'
      ? list.find((b) => b.status === 0)
      : list.find((b) => b.status !== 0 && b.rebuildable !== false);
  const button = buttons[kind];
  if (!build) return;
  if (button.dataset.armed !== 'true') {
    for (const b of Object.values(buttons)) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${kind} #${build.build_number}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  const path = `${API}/apps/${encodeURIComponent(picked)}/builds/${encodeURIComponent(build.slug)}/${kind}`;
  try {
    const res = await dash.fetch(path, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify(kind === 'abort' ? { abort_reason: 'Aborted from a Dotpane pane' } : {}),
    });
    note.textContent = res.ok
      ? kind === 'abort'
        ? `Abort sent for build #${build.build_number}.`
        : `Rebuild of #${build.build_number} started.`
      : `Bitrise answered ${res.status}. The token may not allow this.`;
    if (res.ok) await loadHistory(picked, true);
  } catch (err) {
    note.textContent = why(err);
  }
  render();
}

for (const kind of /** @type {const} */ (['rebuild', 'abort']))
  buttons[kind].addEventListener('click', () => act(kind));

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/apps?sort_by=last_build_at&limit=50');
    apps = (Array.isArray(data?.data) ? data.data : []).filter((a) => a?.slug);
    const wanted = String(dash.props.app ?? '')
      .trim()
      .toLowerCase();
    const named = apps.find((a) => String(a.title ?? '').toLowerCase() === wanted);
    if (named && !picked) picked = named.slug;
    if (!apps.some((a) => a.slug === picked))
      picked = (apps.find((a) => !a.is_disabled) ?? apps[0])?.slug ?? '';
    if (picked) await loadHistory(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
