// Reads up to 6 services' public Statuspage summaries every 15 minutes (keyless, cached 5 minutes
// by the proxy): a tile per service, then components by group, incidents and maintenance.
const SERVICES = {
  GitHub: 'www.githubstatus.com',
  Cloudflare: 'www.cloudflarestatus.com',
  Vercel: 'www.vercel-status.com',
  OpenAI: 'status.openai.com',
  Claude: 'status.claude.com',
  Netlify: 'www.netlifystatus.com',
  DigitalOcean: 'status.digitalocean.com',
  npm: 'status.npmjs.org',
  Discord: 'discordstatus.com',
  Bitbucket: 'bitbucket.status.atlassian.com',
  Twilio: 'status.twilio.com',
  Supabase: 'status.supabase.com',
  Sentry: 'status.sentry.io',
  Dropbox: 'status.dropbox.com',
  Figma: 'status.figma.com',
  Zoom: 'www.zoomstatus.com',
  'Fly.io': 'status.flyio.net',
  Render: 'status.render.com',
  CircleCI: 'status.circleci.com',
  Docker: 'www.dockerstatus.com',
};
const COMPONENT = {
  operational: ['Operational', 'ok'],
  degraded_performance: ['Degraded', 'warn'],
  partial_outage: ['Partial outage', 'bad'],
  major_outage: ['Major outage', 'bad'],
  under_maintenance: ['Maintenance', 'info'],
};
const INDICATOR = {
  none: 'ok',
  minor: 'warn',
  major: 'bad',
  critical: 'bad',
  maintenance: 'info',
};
const MAX = 6;

const tiles = document.getElementById('tiles');
const list = document.getElementById('list');
const msg = document.getElementById('msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
let pages = [];
let picked = '';
let tab = 'components';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function ago(time) {
  if (!Number.isFinite(time)) return '';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

const when = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const at = (text) => {
  const time = Date.parse(text);
  return Number.isFinite(time) ? when.format(time) : '?';
};
const cap = (text) =>
  String(text ?? '')
    .replace(/_/gu, ' ')
    .replace(/^\w/u, (c) => c.toUpperCase());

function chip(text, tone) {
  const node = el('span', 'chip', text);
  node.dataset.tone = tone;
  return node;
}

function dot(tone) {
  const node = el('span', 'dot');
  node.dataset.tone = tone;
  return node;
}

function componentRow(c) {
  const [label, tone] = COMPONENT[c.status] ?? ['Unknown', 'warn'];
  const li = el('li', 'item');
  li.append(dot(tone), el('span', 'name', String(c.name ?? '')), chip(label, tone));
  return li;
}

/** Problems first, then by position on the status page. */
const byState = (a, b) =>
  Number(a.status === 'operational') - Number(b.status === 'operational') ||
  (Number(a.position) || 0) - (Number(b.position) || 0);

function components(data) {
  const all = (Array.isArray(data.components) ? data.components : []).filter(Boolean);
  const groups = all.filter((c) => c.group === true);
  const loose = all.filter((c) => c.group !== true && !c.group_id).sort(byState);
  const rows = loose.map(componentRow);
  for (const g of groups) {
    const kids = all.filter((c) => c.group_id === g.id && c.group !== true).sort(byState);
    if (kids.length === 0) continue;
    const bad = kids.filter((c) => c.status !== 'operational').length;
    const li = el('li', 'group');
    const details = el('details');
    details.open = bad > 0;
    const summary = el('summary', '', String(g.name ?? 'Group'));
    summary.append(
      el(
        'span',
        'side',
        bad > 0 ? `${bad} of ${kids.length} with problems` : `${kids.length} operational`,
      ),
    );
    const ul = el('ul');
    ul.append(...kids.map(componentRow));
    details.append(summary, ul);
    li.append(details);
    rows.push(li);
  }
  return rows.length > 0 ? rows : [el('li', 'msg', 'This page lists no components.')];
}

function incidentRow(i, maintenance) {
  const li = el('li', 'item');
  const tone = maintenance
    ? 'info'
    : i.impact === 'critical' || i.impact === 'major'
      ? 'bad'
      : 'warn';
  li.append(dot(tone), el('span', 'name', String(i.name ?? 'Incident')), chip(cap(i.status), tone));
  if (maintenance) {
    li.append(el('span', 'sub', `${at(i.scheduled_for)} – ${at(i.scheduled_until)}`));
    const names = (Array.isArray(i.components) ? i.components : []).map((c) =>
      String(c?.name ?? ''),
    );
    if (names.length > 0)
      li.append(el('span', 'sub', `Affects ${names.filter(Boolean).join(', ')}`));
  } else {
    li.append(
      el(
        'span',
        'sub',
        `Started ${ago(Date.parse(i.started_at ?? i.created_at))} · ${cap(i.impact)} impact`,
      ),
    );
  }
  const updates = Array.isArray(i.incident_updates) ? i.incident_updates.slice(0, 3) : [];
  for (const u of updates) {
    const p = el('p', 'update');
    p.append(el('b', '', `${cap(u.status)} · ${ago(Date.parse(u.display_at ?? u.created_at))}: `));
    p.append(String(u.body ?? ''));
    li.append(p);
  }
  return li;
}

function renderDetail() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  const page = pages.find((p) => p.name === picked);
  if (!page) return list.replaceChildren();
  if (page.error) return list.replaceChildren(el('li', 'msg', page.error));
  const data = page.data;
  if (tab === 'components') return list.replaceChildren(...components(data));
  const items = tab === 'incidents' ? data.incidents : data.scheduled_maintenances;
  const rows = (Array.isArray(items) ? items : []).map((i) =>
    incidentRow(i, tab === 'maintenance'),
  );
  const none = tab === 'incidents' ? 'No open incidents.' : 'No maintenance scheduled.';
  list.replaceChildren(...(rows.length > 0 ? rows : [el('li', 'msg', none)]));
}

function render() {
  if (!pages.some((p) => p.name === picked)) picked = pages[0]?.name ?? '';
  const trouble = pages.filter((p) => p.error || p.data?.status?.indicator !== 'none').length;
  document.getElementById('summary').textContent =
    trouble === 0 ? `All ${pages.length} fine` : `${trouble} of ${pages.length} with issues`;
  tiles.replaceChildren(
    ...pages.map((p) => {
      const button = el('button', 'tile');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(p.name === picked));
      const indicator = String(p.data?.status?.indicator ?? '');
      button.append(
        dot(p.error ? 'off' : (INDICATOR[indicator] ?? 'warn')),
        el('span', 'name', p.name),
      );
      button.append(
        el(
          'span',
          'sub',
          p.error ? 'Not available' : String(p.data.status?.description ?? 'Unknown'),
        ),
      );
      button.addEventListener('click', () => {
        picked = p.name;
        render();
      });
      return button;
    }),
  );
  renderDetail();
}

async function read(name) {
  try {
    const res = await dash.fetch(`https://${SERVICES[name]}/api/v2/summary.json`, { cache: 300 });
    if (!res.ok) return { name, error: `The status page answered ${res.status}.` };
    return { name, data: /** @type {any} */ (await res.json()) };
  } catch (err) {
    dash.log(name, 'status page call failed:', err.code ?? err);
    return {
      name,
      error: `Could not read the status page (${String(err.code ?? 'bad answer')}).`,
    };
  }
}

async function load() {
  const known = new Map(Object.keys(SERVICES).map((k) => [k.toLowerCase(), k]));
  const asked = (Array.isArray(dash.props.services) ? dash.props.services : []).map((s) =>
    String(s).trim(),
  );
  const names = [...new Set(asked.map((s) => known.get(s.toLowerCase())).filter(Boolean))];
  const unknown = asked.filter((s) => s && !known.has(s.toLowerCase()));
  const chosen = (names.length > 0 ? names : ['GitHub']).slice(0, MAX);
  const notes = [];
  if (unknown.length > 0) notes.push(`Not supported: ${unknown.join(', ')}.`);
  if (names.length > MAX) notes.push(`Showing the first ${MAX}.`);
  msg.textContent = notes.join(' ');
  msg.hidden = notes.length === 0;
  pages = await Promise.all(chosen.map(read));
  render();
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'components';
    renderDetail();
  });

dash.refresh(900, load);
dash.onProps(load);
