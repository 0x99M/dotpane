// Checkly check statuses every 5 minutes, the check list every 30, and the last 100 runs of the
// picked check every 10: a run chart, pass rate, p95, per-location results and a Run now button.
const API = 'https://api.checklyhq.com';
/** @type {Record<string, [string, number, string]>} */
const STATES = {
  failing: ['bad', 0, 'Failing'],
  degraded: ['warn', 1, 'Degraded'],
  passing: ['ok', 2, 'Passing'],
  paused: ['off', 3, 'Paused'],
  pending: ['info', 4, 'No runs yet'],
};
const FIELDS = 'id,hasFailures,hasErrors,isDegraded,runLocation,startedAt,responseTime';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const $ = (id) => document.getElementById(id);
const list = $('list');
const detail = $('detail');
const msg = $('msg');
const note = $('note');
let account = '';
let statuses = [];
let checks = new Map();
let checksAt = 0;
let selected = '';
let filter = '';
let runs = { id: '', at: 0, entries: [] };
let rerun = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('Checkly call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Checkly API key in settings.';
  return err.code ? `Could not reach Checkly (${String(err.code)}).` : String(err.message);
}

function ago(iso) {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const ms = (n) => (n >= 10000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
const failed = (r) => Boolean(r?.hasFailures || r?.hasErrors);

function stateOf(row) {
  if (row.check && row.check.activated === false) return 'paused';
  const s = row.status;
  if (!s) return 'pending';
  if (failed(s)) return 'failing';
  if (s.isDegraded) return 'degraded';
  return 'passing';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: 'Bearer {{secrets.CHECKLY_API_KEY}}',
      'x-checkly-account': account,
      accept: 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (res.status === 401) throw new Error('Checkly answered 401. Check the API key.');
  if (res.status === 403)
    throw new Error('Checkly answered 403. Check the account ID and the key’s role.');
  if (res.status === 402) throw new Error('Checkly answered 402. Your plan does not allow this.');
  if (res.status === 429) throw new Error('Checkly is rate limiting this key. Try again shortly.');
  if (!res.ok) throw new Error(`Checkly answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function rows() {
  const tag = String(dash.props.tag ?? '').trim();
  const out = statuses
    .filter((s) => s && s.checkId)
    .map((s) => ({ id: String(s.checkId), status: s, check: checks.get(s.checkId) }));
  const seen = new Set(out.map((r) => r.id));
  for (const c of checks.values())
    if (!seen.has(c.id)) out.push({ id: String(c.id), status: null, check: c });
  return out
    .filter((r) => !tag || (Array.isArray(r.check?.tags) && r.check.tags.map(String).includes(tag)))
    .sort(
      (a, b) =>
        STATES[stateOf(a)][1] - STATES[stateOf(b)][1] ||
        String(a.check?.name ?? a.status?.name).localeCompare(
          String(b.check?.name ?? b.status?.name),
        ),
    );
}

async function loadRuns(force) {
  if (!selected || (!force && runs.id === selected && Date.now() - runs.at < 595000)) return;
  const id = selected;
  const from = Math.floor(Date.now() / 1000) - 7 * 86400;
  try {
    const data = await call(
      `/v2/check-results/${encodeURIComponent(id)}?limit=100&resultType=FINAL&from=${from}&fields=${FIELDS}`,
    );
    const entries = (Array.isArray(data?.entries) ? data.entries : [])
      .filter((e) => e && Number.isFinite(Date.parse(String(e.startedAt))))
      .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
    runs = { id, at: Date.now(), entries };
  } catch (err) {
    runs = { id, at: Date.now(), entries: [] };
    note.textContent = why(err);
  }
}

function chart(entries) {
  const NS = 'http://www.w3.org/2000/svg';
  const W = 300;
  const H = 96;
  const svg = /** @type {SVGElement} */ (document.createElementNS(NS, 'svg'));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const times = entries.map((e) => Math.max(0, Number(e.responseTime) || 0));
  const max = Math.max(1, ...times);
  const fails = entries.filter(failed).length;
  svg.setAttribute(
    'aria-label',
    `Response time of the last ${entries.length} runs, up to ${ms(max)}, ${fails} failed`,
  );
  const x = (i) => (entries.length < 2 ? W / 2 : 2 + (i * (W - 4)) / (entries.length - 1));
  const y = (t) => H - 4 - (t / max) * (H - 10);
  const line = times.map((t, i) => `${x(i).toFixed(1)},${y(t).toFixed(1)}`).join(' ');
  const area = document.createElementNS(NS, 'polygon');
  area.setAttribute(
    'points',
    `${x(0).toFixed(1)},${H - 4} ${line} ${x(times.length - 1)},${H - 4}`,
  );
  area.setAttribute('fill', '#e3f7a8');
  const poly = document.createElementNS(NS, 'polyline');
  poly.setAttribute('points', line);
  poly.setAttribute('fill', 'none');
  poly.setAttribute('stroke', '#1a1c1f');
  poly.setAttribute('stroke-width', '1.5');
  poly.setAttribute('vector-effect', 'non-scaling-stroke');
  svg.append(area, poly);
  entries.forEach((e, i) => {
    if (!failed(e) && !e.isDegraded) return;
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', x(i).toFixed(1));
    c.setAttribute('cy', y(times[i]).toFixed(1));
    c.setAttribute('r', '3');
    c.setAttribute('fill', failed(e) ? '#c4320a' : '#e3b341');
    svg.append(c);
  });
  return svg;
}

function stat(value, label) {
  const box = el('div', 'stat');
  box.append(el('b', '', value), el('span', '', label));
  return box;
}

function locations(entries) {
  const by = new Map();
  for (const e of entries) {
    const key = String(e.runLocation ?? 'unknown');
    const v = by.get(key) ?? { n: 0, fail: 0, sum: 0 };
    v.n += 1;
    v.fail += failed(e) ? 1 : 0;
    v.sum += Number(e.responseTime) || 0;
    by.set(key, v);
  }
  const table = el('table', 'table');
  const head = el('tr');
  for (const h of ['Location', 'Runs', 'Failed', 'Avg']) head.append(el('th', '', h));
  table.append(head);
  for (const [loc, v] of [...by].sort((a, b) => b[1].n - a[1].n)) {
    const tr = el('tr');
    tr.append(
      el('td', '', loc),
      el('td', '', String(v.n)),
      el('td', '', String(v.fail)),
      el('td', '', ms(v.sum / v.n)),
    );
    table.append(tr);
  }
  return table;
}

async function runNow(row, button) {
  if (button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.textContent = 'Click again to run';
    return;
  }
  button.disabled = true;
  button.textContent = 'Starting…';
  try {
    const data = await call('/v1/check-sessions/trigger', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: { checkId: [row.id] } }),
    });
    const session = Array.isArray(data?.sessions) ? data.sessions[0] : null;
    const where = Array.isArray(session?.runLocations) ? session.runLocations.join(', ') : '';
    note.textContent = `Started a run of ${String(row.check?.name ?? row.status?.name ?? 'the check')}${where ? ` in ${where}` : ''}. Results in about a minute.`;
    clearTimeout(rerun);
    rerun = setTimeout(() => {
      runs.at = 0;
      load();
    }, 60000);
  } catch (err) {
    note.textContent = why(err);
  }
  button.disabled = false;
  button.dataset.armed = 'false';
  button.textContent = 'Run now';
}

function renderDetail(row) {
  if (!row) return detail.replaceChildren(el('p', 'msg', 'Pick a check to see its runs.'));
  const c = row.check ?? {};
  const s = row.status ?? {};
  const parts = [el('h3', '', String(c.name ?? s.name ?? 'Check'))];
  const meta = [
    String(c.checkType ?? '').toLowerCase(),
    Number(c.frequency) ? `every ${Number(c.frequency)} min` : '',
    Array.isArray(c.locations) ? c.locations.map(String).join(', ') : '',
    c.muted ? 'alerts muted' : '',
    Number.isFinite(Number(s.sslDaysRemaining)) && s.sslDaysRemaining !== null
      ? `SSL ${Number(s.sslDaysRemaining)} d left`
      : '',
  ];
  parts.push(el('p', 'caption', meta.filter(Boolean).join(' · ')));
  const entries = runs.id === row.id ? runs.entries : [];
  if (entries.length) {
    const times = entries.map((e) => Number(e.responseTime) || 0).sort((a, b) => a - b);
    const ok = entries.filter((e) => !failed(e)).length;
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const p95 = times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)];
    const stats = el('div', 'stats');
    stats.append(
      stat(`${((ok / entries.length) * 100).toFixed(1)}%`, 'passed'),
      stat(ms(avg), 'average'),
      stat(ms(p95), 'p95'),
      stat(String(entries.length - ok), 'failed'),
    );
    const box = el('div', 'chart');
    box.append(
      chart(entries),
      el(
        'p',
        'caption',
        `Last ${entries.length} runs since ${ago(entries[0].startedAt)} · red failed, amber degraded`,
      ),
    );
    parts.push(stats, box, locations(entries));
    const fails = entries.filter(failed).slice(-5).reverse();
    if (fails.length) {
      const ul = el('ul', 'fails');
      for (const f of fails)
        ul.append(
          el(
            'li',
            '',
            `Failed ${ago(f.startedAt)} in ${String(f.runLocation ?? 'unknown')} after ${ms(Number(f.responseTime) || 0)}`,
          ),
        );
      parts.push(ul);
    }
  } else if (runs.id === row.id) {
    parts.push(el('p', 'msg', 'No runs in the last 7 days.'));
  } else {
    parts.push(el('p', 'msg', 'Loading runs…'));
  }
  const actions = el('div', 'actions');
  const run = el('button', 'act primary', 'Run now');
  run.type = 'button';
  run.disabled = c.activated === false;
  run.addEventListener('click', () => runNow(row, run));
  const open = el('button', 'act', 'Open in Checkly');
  open.type = 'button';
  open.addEventListener('click', () =>
    dash.openLink(`https://app.checklyhq.com/checks/${encodeURIComponent(row.id)}`),
  );
  actions.append(run, open);
  parts.push(actions);
  detail.replaceChildren(...parts);
}

function render() {
  const all = rows();
  const tag = String(dash.props.tag ?? '').trim();
  /** @type {Record<string, number>} */
  const count = {};
  for (const r of all) count[stateOf(r)] = (count[stateOf(r)] ?? 0) + 1;
  $('summary').textContent = [
    `${all.length} check${all.length === 1 ? '' : 's'}${tag ? ` tagged ${tag}` : ''}`,
    count.failing ? `${count.failing} failing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  $('counts').replaceChildren(
    ...Object.keys(STATES)
      .filter((k) => count[k])
      .map((k) => {
        const chip = el('button', 'chip', `${STATES[k][2]} ${count[k]}`);
        chip.type = 'button';
        chip.dataset.tone = STATES[k][0];
        chip.setAttribute('aria-pressed', String(filter === k));
        chip.addEventListener('click', () => {
          filter = filter === k ? '' : k;
          render();
        });
        return chip;
      }),
  );
  const shown = all.filter((r) => !filter || stateOf(r) === filter);
  if (shown.length === 0) {
    list.replaceChildren(
      el('li', 'msg', tag ? `No checks tagged ${tag}.` : 'No checks in this account yet.'),
    );
  } else {
    list.replaceChildren(
      ...shown.slice(0, 100).map((r) => {
        const s = r.status ?? {};
        const state = stateOf(r);
        const li = el('li');
        const b = el('button', 'pick');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(r.id === selected));
        const dot = el('span', 'dot');
        dot.dataset.tone = STATES[state][0];
        b.append(
          dot,
          el('span', 'name', String(r.check?.name ?? s.name ?? 'Check')),
          el('span', 'side', s.updated_at ? ago(s.updated_at) : ''),
          el(
            'span',
            'sub',
            [
              STATES[state][2],
              String(r.check?.checkType ?? '').toLowerCase(),
              s.lastRunLocation ? String(s.lastRunLocation) : '',
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        );
        b.addEventListener('click', async () => {
          selected = r.id;
          note.textContent = '';
          render();
          await loadRuns(true);
          render();
        });
        li.append(b);
        return li;
      }),
    );
  }
  renderDetail(all.find((r) => r.id === selected));
}

async function load() {
  msg.hidden = true;
  account = String(dash.props.account_id ?? '').trim();
  if (!UUID.test(account)) {
    list.replaceChildren();
    detail.replaceChildren();
    return show('Add your Checkly account ID in settings. It is under Account settings, General.');
  }
  try {
    const jobs = [call('/v1/check-statuses')];
    const fresh = Date.now() - checksAt >= 1795000;
    if (fresh) jobs.push(call('/v1/checks?limit=100', { cache: 300 }));
    const [st, ch] = await Promise.all(jobs);
    statuses = Array.isArray(st) ? st : [];
    if (fresh) {
      checks = new Map(
        (Array.isArray(ch) ? ch : []).filter((c) => c && c.id).map((c) => [c.id, c]),
      );
      checksAt = Date.now();
    }
    const all = rows();
    if (!all.some((r) => r.id === selected)) {
      selected = all.find((r) => stateOf(r) !== 'paused')?.id ?? all[0]?.id ?? '';
    }
    render();
    await loadRuns(false);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(300, load);
dash.onProps(() => {
  checksAt = 0;
  selected = '';
  filter = '';
  load();
});
