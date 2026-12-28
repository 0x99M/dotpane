// Asks the Netlify API for a site's last 10 deploys every 5 minutes. With no site set, it first
// picks your most recently updated site from the site list (once per settings change).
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

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let resolved = { prop: null, id: '', name: '' };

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

function ago(time) {
  if (!Number.isFinite(time)) return '';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function stateOf(d) {
  if (d.state === 'ready') return ['Ready', 'ok'];
  if (d.state === 'error') return ['Failed', 'bad'];
  if (d.skipped) return ['Skipped', 'off'];
  if (BUILDING.includes(d.state)) return ['Building', 'warn'];
  return [String(d.state ?? 'Unknown'), 'off'];
}

/** A bare name means <name>.netlify.app; a domain or an API ID is used as given. */
async function siteId(prop) {
  if (resolved.prop === prop && resolved.id) return resolved;
  if (prop) {
    const id = prop.includes('.') || /^[0-9a-f-]{36}$/u.test(prop) ? prop : `${prop}.netlify.app`;
    resolved = { prop, id, name: prop };
    return resolved;
  }
  const res = await dash.fetch(`${API}/sites?filter=all&per_page=100`, { headers: AUTH });
  if (!res.ok) throw new Error(`Netlify answered ${res.status}. Check the token.`);
  const sites = /** @type {any} */ (await res.json()).filter((s) => s && s.id);
  sites.sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0));
  if (sites.length === 0) throw new Error('This token sees no Netlify sites.');
  resolved = { prop, id: sites[0].id, name: String(sites[0].name ?? 'Site') };
  return resolved;
}

function render(deploys) {
  const live = deploys.find((d) => d.published_at);
  document.getElementById('live').textContent = live
    ? `Published ${ago(Date.parse(live.published_at))}`
    : '';
  if (deploys.length === 0) return list.replaceChildren(el('li', 'msg', 'No deploys yet.'));
  list.replaceChildren(
    ...deploys.map((d) => {
      const [label, tone] = stateOf(d);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      const title = String(
        d.title || (d.commit_ref ? `Commit ${String(d.commit_ref).slice(0, 7)}` : 'Deploy'),
      );
      li.append(
        dot,
        el('span', 'name', title),
        el('span', 'side', `${label} · ${ago(Date.parse(d.created_at))}`),
      );
      const parts = [
        String(d.context ?? '').replace(/-/gu, ' '),
        d.branch ? String(d.branch) : '',
        d.commit_ref ? String(d.commit_ref).slice(0, 7) : '',
        Number(d.deploy_time) > 0 ? `built in ${Number(d.deploy_time)} s` : '',
      ];
      li.append(el('span', 'sub', parts.filter(Boolean).join(' · ')));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.site ?? '').trim();
  try {
    const site = await siteId(prop);
    document.getElementById('site').textContent = site.name;
    const res = await dash.fetch(
      `${API}/sites/${encodeURIComponent(site.id)}/deploys?per_page=10`,
      {
        headers: AUTH,
      },
    );
    if (res.status === 404) return show(`Netlify has no site "${site.name}" for this token.`);
    if (!res.ok) return show(`Netlify answered ${res.status}. Check the token.`);
    const deploys = /** @type {any} */ (await res.json());
    render((Array.isArray(deploys) ? deploys : []).filter(Boolean));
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

dash.refresh(300, load);
dash.onProps(load);
