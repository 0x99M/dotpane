// Every 10 minutes: your Heroku apps, and for the picked one its dynos, process formation and the
// last 30 releases with a 14-day chart. Restart and maintenance mode post to the API after a second click.
const API = 'https://api.heroku.com';
const AUTH = {
  authorization: 'Bearer {{secrets.HEROKU_TOKEN}}',
  accept: 'application/vnd.heroku+json; version=3',
};
const STATES = {
  up: ['Up', 'ok'],
  starting: ['Starting', 'warn'],
  crashed: ['Crashed', 'bad'],
  idle: ['Asleep', 'info'],
  down: ['Down', 'off'],
};
const ORDER = ['crashed', 'starting', 'up', 'idle', 'down'];
const RELEASE = {
  succeeded: ['Released', 'ok'],
  pending: ['Pending', 'warn'],
  failed: ['Failed', 'bad'],
  expired: ['Expired', 'off'],
};
const DAYS = 14;
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const buttons = {
  restart: /** @type {HTMLButtonElement} */ (document.getElementById('restart')),
  maintenance: /** @type {HTMLButtonElement} */ (document.getElementById('maintenance')),
};
let apps = [];
let picked = '';
const details = new Map();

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
  dash.log('Heroku call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Heroku API key in settings.';
  return err.code ? `Could not reach Heroku (${String(err.code)}).` : String(err.message);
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

async function get(path, headers = {}) {
  const res = await dash.fetch(`${API}${path}`, { headers: { ...AUTH, ...headers } });
  if (!res.ok) throw new Error(`Heroku answered ${res.status}. Check the API key.`);
  return /** @type {Promise<any>} */ (res.json());
}

function stateOf(rows) {
  if (!rows) return ['', 'off'];
  if (rows.length === 0) return ['No dynos', 'off'];
  const found = ORDER.find((s) => rows.some((d) => d?.state === s)) ?? 'down';
  return STATES[found];
}

/** Dynos and releases on every call; the formation only once an hour. */
async function loadDetail(name, force) {
  const known = details.get(name);
  if (!force && known && Date.now() - known.at < 600000) return;
  const app = encodeURIComponent(name);
  try {
    const [dynos, releases] = await Promise.all([
      get(`/apps/${app}/dynos`),
      get(`/apps/${app}/releases`, { range: 'version ..; order=desc, max=30;' }),
    ]);
    let formation = known?.formation;
    if (!formation || Date.now() - known.formationAt > 3600000) {
      const data = await get(`/apps/${app}/formation`);
      formation = Array.isArray(data) ? data : [];
    }
    details.set(name, {
      at: Date.now(),
      formationAt: formation === known?.formation ? known.formationAt : Date.now(),
      dynos: Array.isArray(dynos) ? dynos : [],
      releases: Array.isArray(releases) ? releases : [],
      formation,
    });
  } catch (err) {
    details.set(name, { at: Date.now(), dynos: [], releases: [], formation: [], error: why(err) });
  }
}

function chart(releases) {
  const svg = document.getElementById('chart');
  const day = 86400000;
  const today = Math.floor(Date.now() / day);
  const days = Array.from({ length: DAYS }, () => ({ ok: 0, bad: 0 }));
  for (const r of releases) {
    const t = Date.parse(String(r.created_at ?? ''));
    if (!Number.isFinite(t)) continue;
    const i = DAYS - 1 - (today - Math.floor(t / day));
    if (i < 0 || i >= DAYS) continue;
    if (r.status === 'failed') days[i].bad += 1;
    else days[i].ok += 1;
  }
  const total = days.reduce((a, d) => a + d.ok + d.bad, 0);
  const failed = days.reduce((a, d) => a + d.bad, 0);
  const w = 300;
  const h = 60;
  const max = Math.max(...days.map((d) => d.ok + d.bad), 1);
  const bw = w / DAYS;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', `${total} releases in ${DAYS} days, ${failed} failed`);
  document.getElementById('chart-label').textContent =
    `Releases per day · ${total} in ${DAYS} days${failed ? ` · ${failed} failed` : ''}`;
  const bars = [];
  days.forEach((d, i) => {
    const okH = ((d.ok / max) * (h - 4)) | 0;
    const badH = ((d.bad / max) * (h - 4)) | 0;
    const parts = [
      { height: okH, y: h - okH, cls: i === DAYS - 1 ? 'bar hi' : 'bar' },
      { height: badH, y: h - okH - badH, cls: 'bar bad' },
    ];
    for (const part of parts) {
      if (part.height <= 0) continue;
      const bar = document.createElementNS(SVG_NS, 'rect');
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', (bw - 2).toFixed(1));
      bar.setAttribute('y', String(part.y));
      bar.setAttribute('height', String(part.height));
      bar.setAttribute('class', part.cls);
      bars.push(bar);
    }
  });
  svg.replaceChildren(...bars);
}

function renderDetail() {
  const a = apps.find((x) => x.name === picked);
  if (!a) return;
  const data = details.get(a.name) ?? { dynos: [], releases: [], formation: [] };
  let [label, tone] = stateOf(details.has(a.name) ? data.dynos : undefined);
  if (a.maintenance) [label, tone] = ['Maintenance', 'warn'];
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(a.name);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  document.getElementById('specs').textContent = [
    String(a.region?.name ?? '').toUpperCase(),
    String(a.stack?.name ?? ''),
    String(a.buildpack_provided_description ?? ''),
    a.team?.name ? `team ${String(a.team.name)}` : '',
    a.web_url ? String(a.web_url).replace(/^https:\/\/|\/$/gu, '') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const chips = document.getElementById('formation');
  chips.replaceChildren(
    ...data.formation
      .filter((f) => f?.type)
      .map((f) => {
        const n = Number(f.quantity) || 0;
        const chip = el('span', 'chip', `${String(f.type)} ${n} × ${String(f.size ?? '')}`);
        chip.dataset.tone = n > 0 ? 'ok' : 'off';
        return chip;
      }),
  );
  buttons.maintenance.textContent = a.maintenance ? 'Maintenance off' : 'Maintenance on';
  buttons.restart.textContent = 'Restart all dynos';
  for (const b of Object.values(buttons)) b.dataset.armed = 'false';
  chart(data.releases);
  const dynoList = document.getElementById('dynos');
  const releaseList = document.getElementById('releases');
  if (data.error) {
    dynoList.replaceChildren(el('li', 'msg', data.error));
    return releaseList.replaceChildren();
  }
  dynoList.replaceChildren(
    ...(data.dynos.length
      ? data.dynos.map((d) => {
          const [l, t] = STATES[d.state] ?? [String(d.state ?? 'Unknown'), 'off'];
          const li = el('li');
          const dot = el('span', 'dot');
          dot.dataset.tone = t;
          li.append(
            dot,
            el('span', 'name', String(d.name ?? d.type ?? '')),
            el('span', 'side', `${l} ${ago(d.updated_at)}`.trim()),
            el(
              'span',
              'sub',
              [
                String(d.size ?? ''),
                String(d.command ?? ''),
                d.release ? `v${d.release.version}` : '',
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          );
          return li;
        })
      : [el('li', 'msg', 'No dynos are running.')]),
  );
  releaseList.replaceChildren(
    ...(data.releases.length
      ? data.releases.map((r) => {
          const [l, t] = RELEASE[r.status] ?? [String(r.status ?? ''), 'off'];
          const li = el('li');
          const dot = el('span', 'dot');
          dot.dataset.tone = r.current ? 'ok' : t === 'ok' ? 'off' : t;
          li.append(
            dot,
            el('span', 'name', `v${Number(r.version) || 0} ${String(r.description ?? '')}`),
            el('span', 'side', ago(r.created_at)),
            el(
              'span',
              'sub',
              [r.current ? 'Current' : l, String(r.user?.email ?? '')].filter(Boolean).join(' · '),
            ),
          );
          return li;
        })
      : [el('li', 'msg', 'No releases yet.')]),
  );
}

function render() {
  const crashed = apps.filter((a) => stateOf(details.get(a.name)?.dynos)[1] === 'bad').length;
  document.getElementById('summary').textContent = [
    `${apps.length} ${apps.length === 1 ? 'app' : 'apps'}`,
    crashed ? `${crashed} crashed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (apps.length === 0) {
    document.getElementById('name').textContent = 'No apps on this account';
    for (const b of Object.values(buttons)) b.hidden = true;
    return;
  }
  picker.replaceChildren(
    ...apps.map((a) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(a.name === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = a.maintenance ? 'warn' : stateOf(details.get(a.name)?.dynos)[1];
      button.append(
        dot,
        priv(el('span', 'name', String(a.name))),
        el('span', 'side', String(a.region?.name ?? '').toUpperCase()),
      );
      button.addEventListener('click', async () => {
        picked = a.name;
        note.textContent = '';
        render();
        await loadDetail(a.name, false);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function act(kind) {
  const a = apps.find((x) => x.name === picked);
  const button = buttons[kind];
  if (!a) return;
  if (button.dataset.armed !== 'true') {
    for (const b of Object.values(buttons)) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent =
      kind === 'restart'
        ? 'Click again to restart every dyno'
        : `Click again to turn maintenance ${a.maintenance ? 'off' : 'on'}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  const app = encodeURIComponent(a.name);
  try {
    const res =
      kind === 'restart'
        ? await dash.fetch(`${API}/apps/${app}/dynos`, { method: 'DELETE', headers: AUTH })
        : await dash.fetch(`${API}/apps/${app}`, {
            method: 'PATCH',
            headers: { ...AUTH, 'content-type': 'application/json' },
            body: JSON.stringify({ maintenance: !a.maintenance }),
          });
    if (res.ok && kind === 'maintenance') a.maintenance = !a.maintenance;
    note.textContent = res.ok
      ? kind === 'restart'
        ? `Restart sent for every dyno of ${a.name}.`
        : `Maintenance mode is ${a.maintenance ? 'on' : 'off'} for ${a.name}.`
      : `Heroku answered ${res.status}. The key may not allow this.`;
    if (res.ok) await loadDetail(a.name, true);
  } catch (err) {
    note.textContent = why(err);
  }
  button.disabled = false;
  render();
}

for (const kind of /** @type {const} */ (['restart', 'maintenance']))
  buttons[kind].addEventListener('click', () => act(kind));

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/apps');
    apps = (Array.isArray(data) ? data : []).filter((a) => a?.name);
    const when = (a) => String(a.released_at ?? a.updated_at ?? '');
    apps.sort((a, b) => when(b).localeCompare(when(a)));
    if (!apps.some((a) => a.name === picked)) picked = apps[0]?.name ?? '';
    if (picked) await loadDetail(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
