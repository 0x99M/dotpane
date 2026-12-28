// Reads one service's public Statuspage summary every 10 minutes (keyless, cached 5 minutes by
// the proxy) and shows the overall state, open incidents and components that are not operational.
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

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const dot = document.getElementById('dot');
const state = document.getElementById('state');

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

function row(tone, name, side, sub) {
  const li = el('li');
  const mark = el('span', 'dot');
  mark.dataset.tone = tone;
  li.append(mark, el('span', 'name', name), el('span', 'side', side));
  if (sub) li.append(el('span', 'sub', sub));
  return li;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function render(data) {
  const indicator = String(data.status?.indicator ?? 'none');
  dot.dataset.tone = INDICATOR[indicator] ?? 'warn';
  state.textContent = String(data.status?.description ?? 'Unknown');
  document.getElementById('updated').textContent =
    `Updated ${ago(Date.parse(data.page?.updated_at))}`;

  const incidents = (Array.isArray(data.incidents) ? data.incidents : []).map((i) => {
    const latest = Array.isArray(i.incident_updates) ? i.incident_updates[0] : undefined;
    const tone = i.impact === 'critical' || i.impact === 'major' ? 'bad' : 'warn';
    return row(
      tone,
      String(i.name ?? 'Incident'),
      String(i.status ?? '').replace(/^\w/u, (c) => c.toUpperCase()),
      latest ? `${ago(Date.parse(latest.created_at))} · ${String(latest.body ?? '')}` : '',
    );
  });
  const components = (Array.isArray(data.components) ? data.components : []).filter(
    (c) => c && c.group !== true,
  );
  const broken = components
    .filter((c) => c.status !== 'operational')
    .map((c) => {
      const [label, tone] = COMPONENT[c.status] ?? ['Unknown', 'warn'];
      return row(tone, String(c.name ?? ''), label);
    });
  const fine =
    broken.length === 0
      ? [row('ok', `All ${components.length} components operational`, '')]
      : [row('ok', `${components.length - broken.length} other components operational`, '')];
  list.replaceChildren(...incidents, ...broken, ...fine);
}

async function load() {
  const picked = String(dash.props.service ?? '');
  const name = Object.hasOwn(SERVICES, picked) ? picked : 'GitHub';
  document.getElementById('title').textContent = name;
  msg.hidden = true;
  try {
    const res = await dash.fetch(`https://${SERVICES[name]}/api/v2/summary.json`, { cache: 300 });
    if (!res.ok) return show(`The ${name} status page answered ${res.status}. Trying again later.`);
    render(/** @type {any} */ (await res.json()));
  } catch (err) {
    dash.log('status page call failed:', err.code ?? err);
    if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
      return show('Too many calls right now. Trying again later.');
    show(`Could not read the ${name} status page (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(600, load);
dash.onProps(load);
