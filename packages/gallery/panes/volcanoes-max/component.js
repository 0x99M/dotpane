// Every USGS-monitored US volcano on a map by aviation colour code, the full list by level and
// the newest observatory notices, from the USGS Volcano Hazards Program (HANS). No key.
const API = 'https://volcanoes.usgs.gov/hans-public/api';
const SVG = 'http://www.w3.org/2000/svg';
const OBS = {
  'Alaska (AVO)': 'avo',
  'Hawaii (HVO)': 'hvo',
  'Cascades (CVO)': 'cvo',
  'California (CalVO)': 'calvo',
  'Yellowstone (YVO)': 'yvo',
  'Northern Mariana Islands': 'nmi',
};
const RANK = { RED: 4, ORANGE: 3, YELLOW: 2, GREEN: 1 };
// The map spans the Mariana Islands (145° E) to Yellowstone (110° W), longitudes taken 0–360.
const LON0 = 138;
const LON1 = 256;
const LAT0 = 66;
const LAT1 = -18;
const map = document.getElementById('map');
const detail = document.getElementById('detail');
const noticeList = document.getElementById('notices');
const volcanoList = document.getElementById('volcanoes');
const clear = document.getElementById('clear');

/** @type {Map<string, any>} */
let places = new Map();
/** @type {any[]} */
let volcanoes = [];
/** @type {any[]} */
let notices = [];
let picked = '';
let tab = 'notices';
let problem = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

const cap = (t) => (t ? t[0] + t.slice(1).toLowerCase() : '');
const colour = (c) => (RANK[c] ? c : 'UNKNOWN');

function ago(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const s = Math.max(0, Date.now() / 1000 - seconds);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} days ago`;
  return new Date(seconds * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
}

function obsFilter() {
  return OBS[String(dash.props.observatory ?? 'All')] ?? '';
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { cache });
  if (!res.ok) throw new Error(`The USGS answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  return Array.isArray(json) ? json : [];
}

async function load() {
  problem = '';
  try {
    // Positions change never, so the 170 KB volcano list is fetched once per session.
    const [list, recent, us] = await Promise.all([
      get('/volcano/getMonitoredVolcanoes', 600),
      get('/notice/getNewestOrRecent', 600),
      places.size > 0 ? Promise.resolve(null) : get('/volcano/getUSVolcanoes', 3600),
    ]);
    if (us) {
      places = new Map(
        us
          .filter((v) => Number.isFinite(v?.latitude) && Number.isFinite(v?.longitude))
          .map((v) => [
            String(v.vnum),
            {
              lat: v.latitude,
              lon: v.longitude,
              region: String(v.region ?? ''),
              elevation: Number(v.elevation_meters),
              threat: String(v.nvews_threat ?? ''),
            },
          ]),
      );
    }
    volcanoes = list
      .filter((v) => v?.vnum && v?.volcano_name)
      .map((v) => ({
        vnum: String(v.vnum),
        name: String(v.volcano_name),
        obs: String(v.obs_abbr ?? ''),
        obsName: String(v.obs_fullname ?? ''),
        color: colour(String(v.color_code ?? '').toUpperCase()),
        level: String(v.alert_level ?? ''),
        sent: Number(v.sent_unixtime),
        url: String(v.notice_url ?? ''),
      }))
      .sort((a, b) => (RANK[b.color] ?? 0) - (RANK[a.color] ?? 0) || a.name.localeCompare(b.name));
    notices = recent
      .filter((n) => n?.noticeIdentifier)
      .map((n) => ({
        id: String(n.noticeIdentifier),
        type: String(n.noticeType ?? ''),
        obs: String(n.obs ?? ''),
        title: String(n.volcanoes ?? ''),
        sent: Number(n.sent_unixtime),
        url: String(n.notice_url ?? ''),
        sections: (Array.isArray(n.sections) ? n.sections : []).map((s) => ({
          vnum: String(s?.vnum ?? ''),
          name: String(s?.volcanoName ?? ''),
          color: colour(String(s?.colorCode ?? '').toUpperCase()),
          synopsis: String(s?.synopsis ?? ''),
        })),
      }));
  } catch (err) {
    dash.log('volcano watch failed:', err?.code ?? String(err));
    problem =
      err?.name === 'DashError'
        ? `Could not reach the USGS (${err.code}).`
        : String(err?.message ?? 'The USGS sent something unexpected.');
  }
  render();
}

function shown() {
  const obs = obsFilter();
  return volcanoes.filter((v) => !obs || v.obs === obs);
}

function drawCounts(rows) {
  const counts = document.getElementById('counts');
  counts.replaceChildren();
  for (const c of ['RED', 'ORANGE', 'YELLOW', 'GREEN']) {
    const n = rows.filter((v) => v.color === c).length;
    if (n > 0) counts.append(el('span', `chip ${c}`, `${n} ${cap(c)}`));
  }
}

function xy(lat, lon) {
  const l = lon < 0 ? lon + 360 : lon;
  return [((l - LON0) / (LON1 - LON0)) * 600, ((LAT0 - lat) / (LAT0 - LAT1)) * 300];
}

function drawMap(rows) {
  map.replaceChildren();
  for (let lon = 140; lon <= 250; lon += 20) {
    const [x] = xy(0, lon);
    const name = lon === 180 ? '180°' : lon < 180 ? `${lon}°E` : `${360 - lon}°W`;
    map.append(
      svg('line', { class: 'grid', x1: x, x2: x, y1: 0, y2: 300 }),
      Object.assign(svg('text', { class: 'gridlabel', x: x + 3, y: 296 }), { textContent: name }),
    );
  }
  for (let lat = -10; lat <= 60; lat += 20) {
    const [, y] = xy(lat, 140);
    const name = lat === 0 ? '0°' : lat > 0 ? `${lat}°N` : `${-lat}°S`;
    map.append(
      svg('line', { class: 'grid', x1: 0, x2: 600, y1: y, y2: y }),
      Object.assign(svg('text', { class: 'gridlabel', x: 3, y: y - 3 }), { textContent: name }),
    );
  }
  // Normal ones first so the raised ones are drawn on top.
  const ordered = [...rows].sort((a, b) => (RANK[a.color] ?? 0) - (RANK[b.color] ?? 0));
  for (const v of ordered) {
    const p = places.get(v.vnum);
    if (!p) continue;
    const [x, y] = xy(p.lat, p.lon);
    const raised = (RANK[v.color] ?? 0) > 1;
    const dot = svg('circle', {
      class: `dot ${v.color}${v.vnum === picked ? ' picked' : ''}`,
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: raised ? 7 : 4,
      tabindex: 0,
      role: 'button',
      'aria-label': `${v.name}, ${cap(v.color)}`,
    });
    const title = svg('title', {});
    title.textContent = `${v.name} · ${cap(v.color)} / ${cap(v.level)}`;
    dot.append(title);
    dot.addEventListener('click', () => pick(v.vnum));
    dot.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') pick(v.vnum);
    });
    map.append(dot);
    if (raised || v.vnum === picked) {
      const label = svg('text', { class: 'dotlabel', x: x + 9, y: y + 4 });
      label.textContent = v.name;
      if (x > 480) {
        label.setAttribute('x', String(x - 9));
        label.setAttribute('text-anchor', 'end');
      }
      map.append(label);
    }
  }
  const raisedCount = rows.filter((v) => (RANK[v.color] ?? 0) > 1).length;
  map.setAttribute(
    'aria-label',
    `Map of ${rows.length} monitored US volcanoes, ${raisedCount} above normal`,
  );
}

function drawDetail() {
  const v = volcanoes.find((x) => x.vnum === picked);
  if (!v) {
    detail.textContent = problem || 'Pick a volcano on the map or in the list.';
    return;
  }
  const p = places.get(v.vnum);
  const facts = [
    p?.region,
    Number.isFinite(p?.elevation) ? `${Math.round(p.elevation).toLocaleString('en-US')} m` : '',
    p?.threat,
    v.obsName,
  ].filter(Boolean);
  const name = el('strong', '', v.name);
  detail.replaceChildren(
    name,
    ` · ${cap(v.color)} / ${cap(v.level)} · last notice ${ago(v.sent) || 'unknown'}`,
    el('br'),
    facts.join(' · '),
  );
}

function noticeItem(n) {
  const li = el('li');
  const b = /** @type {HTMLButtonElement} */ (el('button'));
  b.type = 'button';
  b.title = 'Open this notice on usgs.gov';
  const top = el('span', 'row');
  const worst = n.sections.reduce(
    (a, s) => ((RANK[s.color] ?? 0) > (RANK[a] ?? 0) ? s.color : a),
    'UNKNOWN',
  );
  top.append(el('span', `chip ${worst}`, cap(worst === 'UNKNOWN' ? 'Info' : worst)));
  top.append(el('span', 'name', n.title || 'Notice'));
  b.append(top, el('span', 'small', `${n.type} · ${ago(n.sent)}`));
  const sections = picked ? n.sections.filter((s) => s.vnum === picked) : n.sections;
  for (const s of sections.slice(0, 3)) {
    if (!s.synopsis) continue;
    const text = n.sections.length > 1 ? `${s.name}: ${s.synopsis}` : s.synopsis;
    b.append(el('span', 'synopsis', text));
  }
  b.addEventListener('click', () => {
    if (n.url.startsWith('https://')) void dash.openLink(n.url);
  });
  li.append(b);
  return li;
}

function drawNotices() {
  const obs = obsFilter();
  const rows = notices
    .filter((n) => !obs || n.obs === obs)
    .filter((n) => !picked || n.sections.some((s) => s.vnum === picked))
    .slice(0, 40);
  if (rows.length === 0) {
    noticeList.replaceChildren(
      el('li', 'empty', problem || (picked ? 'No recent notices for this volcano.' : 'Loading…')),
    );
    return;
  }
  noticeList.replaceChildren(...rows.map(noticeItem));
}

function drawVolcanoes(rows) {
  if (rows.length === 0) {
    volcanoList.replaceChildren(el('li', 'empty', problem || 'Loading…'));
    return;
  }
  volcanoList.replaceChildren(
    ...rows.map((v) => {
      const li = el('li');
      const b = /** @type {HTMLButtonElement} */ (el('button'));
      b.type = 'button';
      b.setAttribute('aria-current', String(v.vnum === picked));
      const top = el('span', 'row');
      top.append(el('span', `chip ${v.color}`, cap(v.color)), el('span', 'name', v.name));
      const region = places.get(v.vnum)?.region ?? v.obsName;
      b.append(top, el('span', 'small', `${cap(v.level)} · ${region} · ${ago(v.sent)}`));
      b.addEventListener('click', () => pick(v.vnum));
      li.append(b);
      return li;
    }),
  );
}

function pick(vnum) {
  picked = picked === vnum ? '' : vnum;
  render();
}

function render() {
  const rows = shown();
  if (picked && !rows.some((v) => v.vnum === picked)) picked = '';
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-tab]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
  noticeList.hidden = tab !== 'notices';
  volcanoList.hidden = tab !== 'volcanoes';
  clear.hidden = !picked;
  drawCounts(rows);
  drawMap(rows);
  drawDetail();
  drawNotices();
  drawVolcanoes(rows);
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-tab]')
))
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'notices';
    render();
  });
clear.addEventListener('click', () => {
  picked = '';
  render();
});

dash.refresh(600, load);
dash.onProps(render);
