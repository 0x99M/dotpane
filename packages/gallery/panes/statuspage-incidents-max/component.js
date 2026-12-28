// Runs the status page you own on Atlassian Statuspage: open incidents with their timeline and a form
// to post the next update, components with 90-day uptime, and a 12-week incident history chart.
const API = 'https://api.statuspage.io/v1';
const AUTH = { authorization: 'OAuth {{secrets.STATUSPAGE_API_KEY}}', accept: 'application/json' };
const COMPONENT = {
  major_outage: ['bad', 0, 'Major outage'],
  partial_outage: ['orange', 1, 'Partial outage'],
  degraded_performance: ['warn', 2, 'Degraded'],
  under_maintenance: ['info', 3, 'Maintenance'],
  operational: ['ok', 4, 'Operational'],
};
const IMPACT = {
  critical: 'bad',
  major: 'orange',
  minor: 'warn',
  maintenance: 'info',
  none: 'off',
};
const STATUS = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  verifying: 'Verifying',
  completed: 'Completed',
};
const LIVE = ['investigating', 'identified', 'monitoring', 'resolved'];
const PLANNED = ['scheduled', 'in_progress', 'verifying', 'completed'];
const WEEK = 7 * 86400000;

const $ = (id) => document.getElementById(id);
const list = $('list');
const msg = $('msg');
const note = $('note');
const form = /** @type {HTMLFormElement} */ ($('form'));
const fStatus = /** @type {HTMLSelectElement} */ ($('f-status'));
const fBody = /** @type {HTMLTextAreaElement} */ ($('f-body'));
const fNotify = /** @type {HTMLInputElement} */ ($('f-notify'));
const fPost = /** @type {HTMLButtonElement} */ ($('f-post'));
let page = null;
let pageKey = '';
let pageAt = 0;
let incidents = [];
let components = [];
let history = [];
const uptime = new Map();
const at = { components: 0, history: 0, uptime: 0 };
let tab = 'open';
let editing = null;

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
  dash.log('Statuspage call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Statuspage API key in settings.';
  return err.code ? `Could not reach Statuspage (${String(err.code)}).` : String(err.message);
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

function span(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}

const day = (iso) =>
  new Date(Date.parse(String(iso))).toLocaleDateString([], { month: 'short', day: 'numeric' });
const compOf = (c) => COMPONENT[c?.status] ?? ['off', 5, 'Unknown'];
const startOf = (i) => Date.parse(String(i?.started_at ?? i?.created_at ?? ''));
const pageId = () => encodeURIComponent(String(page?.id ?? ''));

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: { ...AUTH, ...(init.headers ?? {}) },
  });
  if (res.status === 401) throw new Error('Statuspage answered 401. Check the API key.');
  if (res.status === 404)
    throw new Error('Statuspage answered 404. Check the page ID in settings.');
  if (res.status === 420 || res.status === 429)
    throw new Error('Statuspage is rate limiting this key. Try again in a minute.');
  if (!res.ok) throw new Error(`Statuspage answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

async function loadPage() {
  const want = String(dash.props.page_id ?? '').trim();
  if (page && pageKey === want && Date.now() - pageAt < 3600000) return;
  const pages = await call('/pages', { cache: 3600 });
  const all = (Array.isArray(pages) ? pages : []).filter((p) => p && p.id);
  page = want ? (all.find((p) => p.id === want) ?? { id: want, name: '' }) : all[0];
  if (!page) throw new Error('No pages found for this API key.');
  pageKey = want;
  pageAt = Date.now();
  at.components = at.history = at.uptime = 0;
  uptime.clear();
}

async function loadUptime() {
  const comps = components
    .filter((c) => c && c.id && !c.group)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .slice(0, 8);
  await Promise.all(
    comps.map(async (c) => {
      try {
        const u = await call(
          `/pages/${pageId()}/components/${encodeURIComponent(c.id)}/uptime?skip_related_events=true`,
          { cache: 3600 },
        );
        const pct = Number(u?.uptime_percentage);
        if (Number.isFinite(pct)) uptime.set(c.id, { pct, from: String(u.range_start ?? '') });
      } catch (err) {
        dash.log(why(err));
      }
    }),
  );
}

function stale(key, ms) {
  if (Date.now() - at[key] < ms) return false;
  at[key] = Date.now();
  return true;
}

function timeline(i) {
  const ul = el('ul', 'timeline');
  for (const u of (Array.isArray(i.incident_updates) ? i.incident_updates : []).slice(0, 3)) {
    const li = el('li');
    li.append(
      el('b', '', STATUS[u?.status] ?? String(u?.status ?? 'Update')),
      ` · ${ago(u?.display_at ?? u?.created_at)} · ${String(u?.body ?? '')}`,
    );
    ul.append(li);
  }
  return ul;
}

function linkButton(url) {
  const href = String(url ?? '').replace(/^http:\/\//u, 'https://');
  if (!href.startsWith('https://')) return null;
  const b = el('button', 'act', 'Open');
  b.type = 'button';
  b.addEventListener('click', () => dash.openLink(href));
  return b;
}

function incidentRow(i, withActions) {
  const li = el('li');
  const dot = el('span', 'dot');
  dot.dataset.tone = IMPACT[i.impact] ?? 'off';
  const comps = (Array.isArray(i.components) ? i.components : []).map((c) => String(c?.name ?? ''));
  li.append(
    dot,
    el('span', 'name', String(i.name ?? 'Incident')),
    el('span', 'side', STATUS[i.status] ?? String(i.status ?? '')),
    el(
      'span',
      'sub',
      [
        i.impact && i.impact !== 'none' ? `${String(i.impact)} impact` : '',
        `started ${ago(i.started_at ?? i.created_at)}`,
        comps.filter(Boolean).slice(0, 3).join(', '),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  if (!withActions) return li;
  li.append(timeline(i));
  const row = el('span', 'sub row');
  const post = el('button', 'act', 'Post update');
  post.type = 'button';
  post.addEventListener('click', () => openForm(i));
  row.append(post);
  const open = linkButton(i.shortlink);
  if (open) row.append(open);
  li.append(row);
  return li;
}

function openRows() {
  if (incidents.length === 0) return [el('li', 'msg', 'No open incidents.')];
  return incidents.map((i) => incidentRow(i, true));
}

function componentRows() {
  const groups = new Map(components.filter((c) => c?.group).map((c) => [c.id, c.name]));
  const comps = components
    .filter((c) => c && c.id && !c.group)
    .sort((a, b) => compOf(a)[1] - compOf(b)[1] || (a.position ?? 0) - (b.position ?? 0));
  if (comps.length === 0) return [el('li', 'msg', 'This page has no components.')];
  return comps.slice(0, 100).map((c) => {
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = compOf(c)[0];
    li.append(
      dot,
      el('span', 'name', String(c.name ?? 'Component')),
      el('span', 'side', compOf(c)[2]),
    );
    const group = c.group_id ? groups.get(c.group_id) : '';
    if (group) li.append(el('span', 'sub', String(group)));
    const u = uptime.get(c.id);
    if (u) {
      const meter = el('span', 'meter');
      const bar = el('span', 'bar');
      const fill = el('span');
      fill.style.width = `${Math.max(0, Math.min(100, u.pct))}%`;
      bar.append(fill);
      meter.append(bar, `${u.pct.toFixed(2)}% uptime${u.from ? ` since ${day(u.from)}` : ''}`);
      li.append(meter);
    }
    return li;
  });
}

function realtime(i) {
  return i && i.id && !PLANNED.includes(i.status) && i.impact !== 'maintenance';
}

function drawChart() {
  const box = $('chart');
  const now = Date.now();
  const weeks = Array.from({ length: 12 }, () => ({ all: 0, big: 0 }));
  for (const i of history.filter(realtime)) {
    const w = 11 - Math.floor((now - startOf(i)) / WEEK);
    if (w < 0 || w > 11) continue;
    weeks[w].all += 1;
    if (i.impact === 'major' || i.impact === 'critical') weeks[w].big += 1;
  }
  const max = Math.max(1, ...weeks.map((w) => w.all));
  const total = weeks.reduce((s, w) => s + w.all, 0);
  const big = weeks.reduce((s, w) => s + w.big, 0);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = /** @type {SVGElement} */ (document.createElementNS(NS, 'svg'));
  svg.setAttribute('viewBox', '0 0 360 84');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Incidents per week for 12 weeks: ${weeks.map((w) => w.all).join(', ')}`,
  );
  const base = document.createElementNS(NS, 'line');
  for (const [k, v] of Object.entries({ x1: 0, x2: 360, y1: 82, y2: 82 }))
    base.setAttribute(k, String(v));
  base.setAttribute('stroke', '#1a1c1f');
  svg.append(base);
  weeks.forEach((w, n) => {
    for (const [count, fill] of [
      [w.all, '#c9f24d'],
      [w.big, '#1a1c1f'],
    ]) {
      if (!count) continue;
      const h = Math.max(3, (Number(count) / max) * 76);
      const r = document.createElementNS(NS, 'rect');
      for (const [k, v] of Object.entries({
        x: n * 30 + 4,
        y: 82 - h,
        width: 22,
        height: h,
        rx: 2,
      }))
        r.setAttribute(k, String(v));
      r.setAttribute('fill', String(fill));
      svg.append(r);
    }
  });
  const legend = el(
    'p',
    'legend',
    `${total} incident${total === 1 ? '' : 's'} in 12 weeks · ${big} major or critical (dark)`,
  );
  box.replaceChildren(svg, legend);
}

function historyRows() {
  const rows = history.filter((i) => i && i.id).slice(0, 60);
  if (rows.length === 0) return [el('li', 'msg', 'No incidents yet.')];
  return rows.map((i) => {
    const li = incidentRow(i, false);
    const sub = /** @type {HTMLElement} */ (li.querySelector('.sub'));
    const end = Date.parse(String(i.resolved_at ?? ''));
    sub.textContent = [
      day(i.started_at ?? i.created_at),
      i.impact && i.impact !== 'none' ? `${String(i.impact)} impact` : '',
      Number.isFinite(end) ? `lasted ${span(end - startOf(i))}` : 'still open',
    ]
      .filter(Boolean)
      .join(' · ');
    const open = linkButton(i.shortlink);
    if (open) {
      const row = el('span', 'sub row');
      row.append(open);
      li.append(row);
    }
    return li;
  });
}

function render() {
  $('title').textContent = page?.name ? String(page.name) : 'Statuspage desk';
  const comps = components.filter((c) => c && c.id && !c.group);
  const broken = comps.filter((c) => compOf(c)[1] < 3).length;
  $('summary').textContent = incidents.length
    ? `${incidents.length} open incident${incidents.length === 1 ? '' : 's'}`
    : broken
      ? `${broken} component${broken === 1 ? '' : 's'} affected`
      : comps.length
        ? 'All systems operational'
        : '';
  const counts = new Map();
  for (const c of comps) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
  $('counts').replaceChildren(
    ...[...counts]
      .sort((a, b) => compOf({ status: a[0] })[1] - compOf({ status: b[0] })[1])
      .map(([status, n]) => {
        const chip = el('span', 'chip', `${compOf({ status })[2]} ${n}`);
        chip.dataset.tone = compOf({ status })[0];
        return chip;
      }),
  );
  $('tab-open').textContent = incidents.length ? `Open · ${incidents.length}` : 'Open';
  const chart = $('chart');
  chart.hidden = tab !== 'history' || !form.hidden;
  if (tab === 'history') drawChart();
  list.replaceChildren(
    ...(tab === 'open' ? openRows() : tab === 'components' ? componentRows() : historyRows()),
  );
}

function openForm(i) {
  editing = i;
  const statuses = PLANNED.includes(i.status) ? PLANNED : LIVE;
  fStatus.replaceChildren(
    ...statuses.map((s) => {
      const o = el('option', '', STATUS[s]);
      o.value = s;
      return o;
    }),
  );
  fStatus.value = statuses.includes(i.status) ? i.status : statuses[0];
  fBody.value = '';
  fNotify.checked = dash.props.notify !== false;
  $('form-title').textContent = `Update: ${String(i.name ?? 'Incident')}`;
  const current = new Map(components.map((c) => [c?.id, c?.status]));
  $('f-comps').replaceChildren(
    ...(Array.isArray(i.components) ? i.components : [])
      .filter((c) => c && c.id)
      .slice(0, 12)
      .map((c) => {
        const label = el('label', '', String(c.name ?? 'Component'));
        const select = el('select');
        select.dataset.id = String(c.id);
        const now = String(current.get(c.id) ?? c.status ?? 'operational');
        select.dataset.was = now;
        for (const s of Object.keys(COMPONENT)) {
          const o = el('option', '', COMPONENT[s][2]);
          o.value = s;
          select.append(o);
        }
        /** @type {HTMLSelectElement} */ (select).value = now;
        label.append(select);
        return label;
      }),
  );
  fPost.dataset.armed = 'false';
  fPost.textContent = 'Post update';
  fPost.disabled = false;
  form.hidden = false;
  note.textContent = '';
  render();
  fBody.focus();
}

function closeForm() {
  editing = null;
  form.hidden = true;
  render();
}

async function post() {
  if (!editing) return;
  const body = fBody.value.trim();
  if (!body) {
    note.textContent = 'Write a message for the update first.';
    return;
  }
  if (fPost.dataset.armed !== 'true') {
    fPost.dataset.armed = 'true';
    fPost.textContent = fNotify.checked
      ? 'Click again to post and notify'
      : 'Click again to post publicly';
    return;
  }
  /** @type {Record<string, string>} */
  const changes = {};
  for (const s of form.querySelectorAll('#f-comps select')) {
    const sel = /** @type {HTMLSelectElement} */ (s);
    if (sel.value !== sel.dataset.was) changes[String(sel.dataset.id)] = sel.value;
  }
  /** @type {Record<string, unknown>} */
  const incident = { status: fStatus.value, body, deliver_notifications: fNotify.checked };
  if (Object.keys(changes).length) incident.components = changes;
  fPost.disabled = true;
  fPost.textContent = 'Posting…';
  try {
    await call(`/pages/${pageId()}/incidents/${encodeURIComponent(String(editing.id))}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ incident }),
    });
    note.textContent = `Posted an update to ${String(editing.name ?? 'the incident')}: ${STATUS[fStatus.value] ?? 'updated'}.`;
    at.components = 0;
    closeForm();
    load();
  } catch (err) {
    note.textContent = why(err);
    fPost.disabled = false;
    fPost.dataset.armed = 'false';
    fPost.textContent = 'Post update';
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  post();
});
$('f-cancel').addEventListener('click', closeForm);
fBody.addEventListener('input', () => {
  fPost.dataset.armed = 'false';
  fPost.textContent = 'Post update';
});

for (const button of document.querySelectorAll('[data-tab]'))
  button.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'open';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b === button));
    render();
  });

async function load() {
  msg.hidden = true;
  try {
    await loadPage();
    const id = pageId();
    const jobs = [
      call(`/pages/${id}/incidents/unresolved?per_page=50`).then((d) => {
        incidents = (Array.isArray(d) ? d : []).filter((i) => i && i.id);
      }),
    ];
    if (stale('components', 595000))
      jobs.push(
        call(`/pages/${id}/components?per_page=100`).then((d) => {
          components = Array.isArray(d) ? d : [];
        }),
      );
    if (stale('history', 1795000))
      jobs.push(
        call(`/pages/${id}/incidents?limit=100`)
          .then((d) => {
            history = (Array.isArray(d) ? d : []).filter((i) => i && i.id);
          })
          .catch((err) => dash.log(why(err))),
      );
    await Promise.all(jobs);
    if (stale('uptime', 6 * 3600000)) await loadUptime();
    render();
  } catch (err) {
    at.components = 0;
    show(why(err));
  }
}

dash.refresh(300, load);
dash.onProps(() => {
  page = null;
  load();
});
