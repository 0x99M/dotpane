// Every 5 minutes: a Netlify site's last 30 deploys as a build-time chart, with the failures
// explained; every 30 minutes: all your sites and their live deploy.
const API = 'https://api.netlify.com/api/v1';
const AUTH = { authorization: 'Bearer {{secrets.NETLIFY_TOKEN}}' };
const BUILDING = [
  'new',
  'pending_review',
  'enqueued',
  'building',
  'uploading',
  'uploaded',
  'preparing',
  'prepared',
  'processing',
  'processed',
];

const msg = document.getElementById('msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
let tab = 'site';
let sites = [];
let sitesAt = 0;
let chosen = null;
let lastProp = null;
let deploys = [];

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Bars in a 300 × 80 box; each item is { value, tone } with tone '', 'hi' or 'bad'. */
function barChart(svg, items, label) {
  const w = 300;
  const h = 80;
  const max = Math.max(...items.map((i) => i.value), 1);
  const step = w / Math.max(items.length, 1);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', label);
  svg.replaceChildren(
    ...items.map((item, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const height = Math.max((item.value / max) * (h - 4), item.value > 0 ? 2 : 1);
      bar.setAttribute('class', `bar ${item.tone}`.trim());
      bar.setAttribute('x', (i * step + step * 0.15).toFixed(1));
      bar.setAttribute('width', (step * 0.7).toFixed(1));
      bar.setAttribute('y', (h - height).toFixed(1));
      bar.setAttribute('height', height.toFixed(1));
      return bar;
    }),
  );
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dot(tone) {
  const node = el('span', 'dot');
  node.dataset.tone = tone;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(time) {
  if (!Number.isFinite(time)) return '–';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

const seconds = (s) => (s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

function stateOf(d) {
  if (d?.state === 'ready') return ['Ready', 'ok'];
  if (d?.state === 'error') return ['Failed', 'bad'];
  if (BUILDING.includes(d?.state)) return ['Building', 'warn'];
  return [String(d?.state ?? 'No deploy'), 'off'];
}

/** Build seconds: deploy_time when Netlify gives it, else created → updated. */
function buildTime(d) {
  const given = Number(d.deploy_time);
  if (given > 0) return given;
  const span = (Date.parse(d.updated_at) - Date.parse(d.created_at)) / 1000;
  return Number.isFinite(span) && span > 0 ? span : 0;
}

async function loadSites(force) {
  if (!force && Date.now() - sitesAt < 1800000) return;
  const res = await dash.fetch(`${API}/sites?filter=all&per_page=100`, { headers: AUTH });
  if (!res.ok) throw new Error(`Netlify answered ${res.status}. Check the token.`);
  const list = /** @type {any} */ (await res.json());
  sites = (Array.isArray(list) ? list : []).filter((s) => s && s.id);
  sites.sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0));
  sitesAt = Date.now();
}

/** A bare name means <name>.netlify.app; a domain or an API ID is used as given. */
async function target() {
  const prop = String(dash.props.site ?? '').trim();
  if (prop !== lastProp) {
    lastProp = prop;
    chosen = null;
  }
  if (chosen) return chosen;
  if (prop) {
    const id = prop.includes('.') || /^[0-9a-f-]{36}$/u.test(prop) ? prop : `${prop}.netlify.app`;
    return { id, name: prop };
  }
  await loadSites(sites.length === 0);
  if (sites.length === 0) throw new Error('This token sees no Netlify sites.');
  return { id: sites[0].id, name: String(sites[0].name ?? 'Site') };
}

function renderSite() {
  const done = deploys.filter((d) => d.state === 'ready' || d.state === 'error');
  const ok = done.filter((d) => d.state === 'ready').length;
  document.getElementById('success').textContent =
    done.length > 0 ? `${ok} of ${done.length}` : '–';
  const times = done
    .map(buildTime)
    .filter((t) => t > 0)
    .sort((a, b) => a - b);
  document.getElementById('median').textContent =
    times.length > 0 ? seconds(times[Math.floor(times.length / 2)]) : '–';
  const live = deploys.find((d) => d.published_at);
  document.getElementById('published').textContent = live
    ? ago(Date.parse(live.published_at))
    : '–';
  document.getElementById('building').textContent = String(
    deploys.filter((d) => BUILDING.includes(d.state)).length,
  );

  const chartable = [...done].reverse();
  const items = chartable.map((d, i) => ({
    value: buildTime(d),
    tone: d.state === 'error' ? 'bad' : i === chartable.length - 1 ? 'hi' : '',
  }));
  const peak = Math.max(...items.map((i) => i.value), 0);
  document.getElementById('chart-label').textContent =
    items.length > 0
      ? `Build time, last ${items.length} deploys · longest ${seconds(peak)}`
      : 'No finished deploys yet';
  barChart(
    document.getElementById('chart'),
    items,
    items.length > 0
      ? `Build times of the last ${items.length} deploys, longest ${seconds(peak)}, ${done.length - ok} failed`
      : 'No finished deploys',
  );

  const failures = deploys.filter((d) => d.state === 'error').slice(0, 5);
  const list = document.getElementById('failures');
  if (failures.length === 0)
    return list.replaceChildren(el('li', '', 'No failed deploys in this list.'));
  list.replaceChildren(
    ...failures.map((d) => {
      const li = el('li');
      const title = String(d.title || 'Deploy');
      li.append(
        dot('bad'),
        el('span', 'name', `${title} · ${String(d.branch ?? '')}`),
        el('span', 'side', ago(Date.parse(d.created_at))),
      );
      const error = String(d.error_message ?? '');
      const notes = (Array.isArray(d.summary?.messages) ? d.summary.messages : [])
        .filter((m) => m?.type === 'error')
        .map((m) => (error.includes(String(m.title)) ? [m.description] : [m.title, m.description]))
        .map((parts) => parts.filter(Boolean).map(String).join(': '));
      const why = [error, ...notes].filter(Boolean);
      li.append(el('span', 'why', [...new Set(why)].join('\n') || 'Netlify gave no reason.'));
      return li;
    }),
  );
}

function renderSites() {
  const list = document.getElementById('view-sites');
  if (sites.length === 0) return list.replaceChildren(el('li', 'msg', 'No sites loaded yet.'));
  list.replaceChildren(
    ...sites.map((s) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      const [label, tone] = stateOf(s.published_deploy);
      const p = s.published_deploy;
      button.append(dot(tone), el('span', 'name', String(s.name ?? 'Site')));
      button.append(
        el(
          'span',
          'side',
          p ? `${label} · ${ago(Date.parse(p.published_at ?? p.updated_at))}` : 'Never published',
        ),
      );
      const sub = [
        String(s.ssl_url || s.url || ''),
        p && buildTime(p) > 0 ? `built in ${seconds(buildTime(p))}` : '',
      ];
      button.append(el('span', 'sub', sub.filter(Boolean).join(' · ')));
      button.addEventListener('click', () => {
        chosen = { id: s.id, name: String(s.name ?? 'Site') };
        tab = 'site';
        void load();
      });
      li.append(button);
      return li;
    }),
  );
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  document.getElementById('view-site').hidden = tab !== 'site';
  document.getElementById('view-sites').hidden = tab !== 'sites';
  renderSite();
  renderSites();
}

async function load() {
  msg.hidden = true;
  try {
    const site = await target();
    document.getElementById('site').textContent = site.name;
    const res = await dash.fetch(
      `${API}/sites/${encodeURIComponent(site.id)}/deploys?per_page=30`,
      { headers: AUTH },
    );
    if (res.status === 404) show(`Netlify has no site "${site.name}" for this token.`);
    else if (!res.ok) show(`Netlify answered ${res.status}. Check the token.`);
    else deploys = /** @type {any} */ ((await res.json()) ?? []).filter(Boolean);
    await loadSites(false);
    render();
  } catch (err) {
    dash.log('Netlify call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Netlify token in settings.');
    show(
      err.code
        ? `Could not reach Netlify (${String(err.code)}).`
        : String(err.message ?? 'Netlify call failed.'),
    );
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'site';
    render();
  });

dash.refresh(300, load);
dash.onProps(load);
