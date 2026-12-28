// US volcanoes whose alert level is above normal, from the USGS Volcano Hazards Program's
// public notice service (HANS). No key; refreshed every 10 minutes.
const API_URL = 'https://volcanoes.usgs.gov/hans-public/api/volcano/getElevatedVolcanoes';
const OBS = {
  'Alaska (AVO)': 'avo',
  'Hawaii (HVO)': 'hvo',
  'Cascades (CVO)': 'cvo',
  'California (CalVO)': 'calvo',
  'Yellowstone (YVO)': 'yvo',
  'Northern Mariana Islands': 'nmi',
};
const RANK = { RED: 4, ORANGE: 3, YELLOW: 2, GREEN: 1 };
const list = document.getElementById('list');
const summary = document.getElementById('summary');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function ago(seconds) {
  const s = Math.max(0, Date.now() / 1000 - seconds);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

const cap = (t) => (t ? t[0] + t.slice(1).toLowerCase() : '');

async function load() {
  const choice = String(dash.props.observatory ?? 'All');
  const obs = OBS[choice] ?? '';
  document.getElementById('scope').textContent = obs ? choice : 'All US';
  try {
    const res = await dash.fetch(API_URL, { cache: 600 });
    if (!res.ok) throw new Error(`The USGS answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    const rows = (Array.isArray(json) ? json : [])
      .map((v) => ({
        name: String(v?.volcano_name ?? ''),
        obs: String(v?.obs_abbr ?? ''),
        obsName: String(v?.obs_fullname ?? ''),
        color: String(v?.color_code ?? '').toUpperCase(),
        level: String(v?.alert_level ?? ''),
        sent: Number(v?.sent_unixtime),
        url: String(v?.notice_url ?? ''),
      }))
      .filter((v) => v.name && (!obs || v.obs === obs))
      .sort((a, b) => (RANK[b.color] ?? 0) - (RANK[a.color] ?? 0) || b.sent - a.sent);
    render(rows);
  } catch (err) {
    dash.log('volcano alerts failed:', err?.code ?? String(err));
    summary.textContent =
      err?.name === 'DashError'
        ? `Could not reach the USGS (${err.code}).`
        : String(err?.message ?? 'The USGS sent something unexpected.');
  }
}

function render(rows) {
  summary.textContent =
    rows.length === 0 ? '' : `${rows.length} volcano${rows.length === 1 ? '' : 'es'} above normal`;
  if (rows.length === 0) {
    list.replaceChildren(el('li', 'empty', 'Every monitored volcano here is at normal level.'));
    return;
  }
  list.replaceChildren(
    ...rows.map((v) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.title = 'Open the latest notice';
      const when = Number.isFinite(v.sent) ? ` · ${ago(v.sent)}` : '';
      b.append(
        el('span', `chip ${v.color}`, v.color ? cap(v.color) : '–'),
        el('span', 'name', v.name),
        el('span', 'level', cap(v.level)),
        el('span', 'meta', `${v.obsName}${when}`),
      );
      b.addEventListener('click', () => {
        if (v.url.startsWith('https://')) void dash.openLink(v.url);
      });
      li.append(b);
      return li;
    }),
  );
}

dash.refresh(600, load);
dash.onProps(load);
