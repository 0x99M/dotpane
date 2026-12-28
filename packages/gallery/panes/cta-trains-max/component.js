// A CTA 'L' board for up to four stations (one Train Tracker call, your free key), with a line
// filter, the status of every line and the CTA's active rail alerts, yours marked first.
const board = document.getElementById('board');
const statusEl = document.getElementById('status');
const alertsEl = document.getElementById('alerts');
const linesEl = document.getElementById('lines');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const LINES = {
  Red: ['Red', '#c60c30', '#fff'],
  Blue: ['Blue', '#00a1de', '#fff'],
  Brn: ['Brown', '#62361b', '#fff'],
  G: ['Green', '#009b3a', '#fff'],
  Org: ['Orange', '#f9461c', '#fff'],
  P: ['Purple', '#522398', '#fff'],
  Pink: ['Pink', '#e27ea6', '#fff'],
  Y: ['Yellow', '#f9e300', '#1a1c1f'],
};
const PUBLIC = 'https://www.transitchicago.com/api/1.0';

class Problem extends Error {}

let stations = [];
let lineStatus = [];
let alerts = [];
let fetchedAt = 0;
let infoAt = 0;
let timer = 0;
const hidden = new Set();

function wall(s) {
  return Date.parse(`${String(s ?? '').slice(0, 19)}Z`);
}

function list(value) {
  if (Array.isArray(value)) return value;
  return value && typeof value === 'object' ? [value] : [];
}

function ids() {
  const raw = Array.isArray(dash.props.stations) ? dash.props.stations : [];
  return [
    ...new Set(raw.map((s) => String(s ?? '').trim()).filter((s) => /^4\d{4}$/.test(s))),
  ].slice(0, 4);
}

async function loadArrivals(mapids) {
  const q = mapids.map((id) => `mapid=${id}`).join('&');
  const res = await dash.fetch(
    `https://lapi.transitchicago.com/api/1.0/ttarrivals.aspx?${q}&outputType=JSON&key={{secrets.CTA_TRAIN_KEY}}`,
    { cache: 60 },
  );
  if (!res.ok) throw new Problem(`CTA Train Tracker answered ${res.status}.`);
  /** @type {any} */
  const json = await res.json();
  const tt = json?.ctatt ?? {};
  const code = String(tt.errCd ?? '0');
  if (code === '101') throw new Problem('CTA refused the key — check it in settings.');
  if (code === '102') throw new Problem('The key has used up its calls for today.');
  if (code !== '0')
    throw new Problem(`CTA: ${String(tt.errNm ?? 'error')} — check the station IDs.`);
  const now = Date.now();
  const base = wall(tt.tmst);
  const per = Math.min(10, Math.max(1, Number(dash.props.perStation) || 4));
  const byStation = new Map(
    mapids.map((id) => [id, { id, name: `Station ${id}`, per, trains: [] }]),
  );
  for (const e of list(tt.eta)) {
    const st = byStation.get(String(e?.staId ?? ''));
    if (!st) continue;
    if (e?.staNm) st.name = String(e.staNm);
    const diff = wall(e?.arrT) - base;
    st.trains.push({
      at: now + (Number.isFinite(diff) ? diff : 0),
      rt: String(e?.rt ?? ''),
      dest: String(e?.destNm ?? 'Train'),
      toward: String(e?.stpDe ?? ''),
      run: String(e?.rn ?? ''),
      due: e?.isApp === '1',
      late: e?.isDly === '1',
      sched: e?.isSch === '1',
    });
  }
  stations = [...byStation.values()];
  fetchedAt = now;
}

async function loadInfo() {
  const [routes, al] = await Promise.all([
    dash.fetch(`${PUBLIC}/routes.aspx?type=rail&outputType=JSON`, { cache: 600 }),
    dash.fetch(
      `${PUBLIC}/alerts.aspx?routeid=Red,Blue,Brn,G,Org,P,Pink,Y&activeonly=true&outputType=JSON`,
      {
        cache: 600,
      },
    ),
  ]);
  if (routes.ok) {
    /** @type {any} */
    const json = await routes.json();
    lineStatus = list(json?.CTARoutes?.RouteInfo).map((r) => ({
      id: String(r?.ServiceId ?? ''),
      name: String(r?.Route ?? ''),
      status: String(r?.RouteStatus ?? ''),
    }));
  }
  if (al.ok) {
    /** @type {any} */
    const json = await al.json();
    alerts = list(json?.CTAAlerts?.Alert).map((a) => {
      const services = list(a?.ImpactedService?.Service);
      return {
        head: String(a?.Headline ?? 'Alert'),
        text: String(a?.ShortDescription ?? ''),
        impact: String(a?.Impact ?? ''),
        score: Number(a?.SeverityScore) || 0,
        routes: services
          .filter((s) => s?.ServiceType === 'R')
          .map((s) => String(s?.ServiceId ?? '')),
        stations: services
          .filter((s) => s?.ServiceType === 'T')
          .map((s) => String(s?.ServiceId ?? '')),
      };
    });
  }
}

async function load() {
  const mapids = ids();
  if (!mapids.length) {
    note.textContent = 'Add CTA station IDs (such as 40380) in settings.';
    return;
  }
  try {
    await loadArrivals(mapids);
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('CTA call failed:', err?.code ?? err);
      note.textContent = 'Could not reach CTA Train Tracker.';
    }
  }
  if (Date.now() - infoAt > 14 * 60000) {
    infoAt = Date.now();
    await loadInfo().catch((err) => dash.log('CTA alerts failed:', err?.code ?? err));
  }
  render();
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(rt) {
  const [name, bg, fg] = LINES[rt] ?? [rt || 'L', '#1a1c1f', '#fff'];
  const b = el('span', 'badge', name);
  b.style.background = bg;
  b.style.color = fg;
  return b;
}

function myLines() {
  const set = new Set();
  for (const s of stations) for (const t of s.trains) set.add(t.rt);
  return set;
}

function renderBoard() {
  const lines = myLines();
  linesEl.replaceChildren(
    ...[...lines].map((rt) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!hidden.has(rt)));
      const dot = el('i');
      dot.style.background = (LINES[rt] ?? [])[1] ?? '#1a1c1f';
      b.append(dot, (LINES[rt] ?? [rt])[0]);
      b.addEventListener('click', () => {
        if (hidden.has(rt)) hidden.delete(rt);
        else hidden.add(rt);
        render();
      });
      return b;
    }),
  );
  board.replaceChildren(
    ...stations.map((s) => {
      const card = el('section', 'card');
      const groups = new Map();
      for (const t of s.trains
        .filter((x) => x.at > Date.now() - 45000 && !hidden.has(x.rt))
        .sort((a, b) => a.at - b.at)) {
        const key = `${t.rt}|${t.dest}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(t);
      }
      const ul = el('ul');
      for (const g of [...groups.values()].slice(0, s.per)) {
        const first = g[0];
        const li = el('li', 'row');
        const where = el('span', 'where', first.dest);
        const small = el(
          'small',
          first.late ? 'warn' : '',
          first.late ? 'Delayed' : first.sched ? 'Scheduled' : first.toward,
        );
        where.append(small);
        const times = el('span', 'times');
        g.slice(0, 3).forEach((t, i) => {
          const m = Math.floor((t.at - Date.now()) / 60000);
          const due = t.due || m <= 0;
          if (i > 0) times.append(' · ');
          times.append(
            el(i === 0 ? 'b' : 'span', i === 0 && due ? 'now' : '', due ? 'Due' : `${m} min`),
          );
        });
        li.append(badge(first.rt), where, times);
        ul.append(li);
      }
      const h = el('h3', '', s.name);
      h.append(el('small', '', s.id));
      card.append(h, groups.size ? ul : el('p', 'empty', 'No trains predicted right now.'));
      return card;
    }),
  );
}

function renderInfo() {
  const lines = myLines();
  const ids2 = new Set(stations.map((s) => s.id));
  statusEl.replaceChildren(
    ...(lineStatus.length
      ? lineStatus.map((l) => {
          const li = el('li', lines.has(l.id) ? 'mine' : '');
          const b = el('b');
          b.append(badge(l.id), ` ${l.name}`);
          const normal = /normal/i.test(l.status);
          li.append(b, el('p', '', normal ? 'Normal service' : l.status || 'No status'));
          return li;
        })
      : [el('li', 'empty', 'Line status is not available right now.')]),
  );
  const mine = (a) => a.routes.some((r) => lines.has(r)) || a.stations.some((s) => ids2.has(s));
  const sorted = alerts
    .slice()
    .sort((a, b) => Number(mine(b)) - Number(mine(a)) || b.score - a.score);
  alertsEl.replaceChildren(
    ...(sorted.length
      ? sorted.map((a) => {
          const li = el('li', mine(a) ? 'mine' : '');
          const b = el('b');
          b.append(el('span', a.score >= 50 ? 'tag severe' : 'tag', a.impact || 'Alert'), a.head);
          li.append(b, el('p', '', a.text));
          return li;
        })
      : [el('li', 'empty', 'No active rail alerts.')]),
  );
  document.getElementById('alert-count').textContent = sorted.filter(mine).length
    ? String(sorted.filter(mine).length)
    : '';
}

function render() {
  clearTimeout(timer);
  renderBoard();
  renderInfo();
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]'))
      t.setAttribute('aria-selected', String(t === tab));
    const name = tab.getAttribute('data-tab');
    for (const view of document.querySelectorAll('.view'))
      /** @type {HTMLElement} */ (view).hidden = view.id !== name;
    linesEl.hidden = name !== 'board';
  });

dash.refresh(180, load);
dash.onProps(load);
