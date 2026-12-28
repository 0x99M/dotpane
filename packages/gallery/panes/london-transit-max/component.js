// A London board (TfL Unified API, your free app key): arrivals at one station every 3 minutes,
// counted down locally, and the status of several modes every 10 minutes with disruption details.
const API = 'https://api.tfl.gov.uk';
const KEY = 'app_key={{secrets.TFL_APP_KEY}}';
const MODES = {
  tube: 'Tube',
  'elizabeth-line': 'Elizabeth',
  dlr: 'DLR',
  overground: 'Overground',
  tram: 'Tram',
};
const COLOURS = {
  bakerloo: '#b36305',
  central: '#e32017',
  circle: '#ffd300',
  district: '#00782a',
  'hammersmith-city': '#f3a9bb',
  jubilee: '#a0a5a9',
  metropolitan: '#9b0056',
  northern: '#000000',
  piccadilly: '#003688',
  victoria: '#0098d4',
  'waterloo-city': '#95cdba',
  elizabeth: '#6950a1',
  dlr: '#00a4a7',
  liberty: '#5d6061',
  lioness: '#faa61a',
  mildmay: '#0071fd',
  suffragette: '#5bbd72',
  weaver: '#823a62',
  windrush: '#ed1b00',
  tram: '#84b817',
};
const CALM = new Set([10, 18, 19, 20]);
const platformsEl = document.getElementById('platforms');
const linesEl = document.getElementById('lines');
const modesEl = document.getElementById('modes');
const note = document.getElementById('note');

class Problem extends Error {}

const state = {
  arrivals: [],
  arrivalsAt: 0,
  station: '',
  lines: /** @type {any[] | null} */ (null),
  statusAt: 0,
  filter: 'all',
  open: '',
};
let timer = 0;

function stopId() {
  const id = String(dash.props.stop ?? '').trim();
  return /^[\w-]{3,40}$/.test(id) ? id : '';
}

function modes() {
  const raw = Array.isArray(dash.props.modes) ? dash.props.modes : [];
  const list = raw.map((m) => String(m).trim().toLowerCase()).filter((m) => m in MODES);
  return list.length > 0 ? [...new Set(list)] : Object.keys(MODES);
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}${path.includes('?') ? '&' : '?'}${KEY}`, { cache });
  // TfL answers a wrong key with 429 "Invalid app_key is provided."
  const badKey = res.status === 429 && /app_key/i.test(await res.text());
  if (res.status === 401 || res.status === 403 || badKey)
    throw new Problem('TfL refused the key — check it in settings.');
  if (res.status === 429) throw new Problem('TfL rate limit reached. Trying again soon.');
  if (res.status === 404) throw new Problem('TfL does not know that station ID.');
  if (!res.ok) throw new Problem(`TfL answered ${res.status}. Trying again soon.`);
  return /** @type {any} */ (await res.json());
}

function tidy(name) {
  return String(name ?? '')
    .replace(/ (Underground|DLR|Rail) Station$/, '')
    .replace(/ (Underground|DLR|Rail|Tram) Stop$/, '')
    .trim();
}

function worst(statuses) {
  let pick = null;
  for (const s of statuses) {
    const sev = Number(s?.statusSeverity);
    if (!Number.isFinite(sev)) continue;
    const bad = !CALM.has(sev);
    if (pick === null || (bad && (!pick.bad || sev < pick.sev)))
      pick = { sev, bad, text: String(s.statusSeverityDescription ?? 'No report') };
  }
  return pick ?? { sev: 10, bad: false, text: 'No report' };
}

function when(iso) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/London',
  });
}

async function loadArrivals(id) {
  const json = await get(`/StopPoint/${encodeURIComponent(id)}/Arrivals`, 60);
  const list = Array.isArray(json) ? json : [];
  state.station = tidy(list[0]?.stationName) || id;
  state.arrivals = list
    .map((a) => ({
      line: String(a?.lineId ?? ''),
      lineName: String(a?.lineName ?? a?.lineId ?? ''),
      platform: String(a?.platformName ?? '').trim() || 'Platform',
      dest: tidy(a?.destinationName) || String(a?.towards ?? '').trim() || 'Check front of train',
      where: String(a?.currentLocation ?? '').trim(),
      time: Date.parse(a?.expectedArrival ?? ''),
    }))
    .filter((a) => Number.isFinite(a.time))
    .sort((a, b) => a.time - b.time);
  state.arrivalsAt = Date.now();
}

async function loadStatus() {
  const json = await get(`/Line/Mode/${modes().join(',')}/Status`, 300);
  state.lines = (Array.isArray(json) ? json : [])
    .map((line, i) => {
      const statuses = Array.isArray(line?.lineStatuses) ? line.lineStatuses : [];
      const details = [];
      for (const s of statuses) {
        const reason = String(s?.reason ?? '').trim();
        if (!reason || details.some((d) => d.reason === reason)) continue;
        const periods = (Array.isArray(s?.validityPeriods) ? s.validityPeriods : [])
          .map((p) => [when(p?.fromDate), when(p?.toDate)].filter(Boolean).join(' – '))
          .filter(Boolean);
        details.push({ reason, periods });
      }
      return {
        id: String(line?.id ?? ''),
        name: String(line?.name ?? line?.id ?? 'Line'),
        mode: String(line?.modeName ?? ''),
        status: worst(statuses),
        details,
        i,
      };
    })
    .filter((l) => l.id)
    .sort((a, b) =>
      a.status.bad === b.status.bad
        ? a.status.bad
          ? a.status.sev - b.status.sev
          : a.i - b.i
        : a.status.bad
          ? -1
          : 1,
    );
  state.statusAt = Date.now();
}

async function load() {
  const id = stopId();
  const jobs = [];
  if (id) jobs.push(loadArrivals(id));
  if (Date.now() - state.statusAt > 9.5 * 60000) jobs.push(loadStatus());
  const results = await Promise.allSettled(jobs);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed && failed.status === 'rejected') {
    const err = failed.reason;
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('TfL call failed:', err?.code ?? err);
      note.textContent = 'Could not reach TfL.';
    }
  } else note.textContent = id ? '' : 'Enter a station ID in settings to see arrivals.';
  render();
}

function minutes(time) {
  const m = Math.floor((time - Date.now()) / 60000);
  return m <= 0 ? 'Due' : `${m} min`;
}

function renderArrivals() {
  document.getElementById('station').textContent = state.station
    ? `Arrivals · ${state.station}`
    : 'Arrivals';
  document.getElementById('updated').textContent = state.arrivalsAt
    ? new Date(state.arrivalsAt).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/London',
      })
    : '';
  const live = state.arrivals.filter((a) => a.time > Date.now() - 30000);
  if (live.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = state.arrivalsAt ? 'No arrivals predicted right now.' : '…';
    platformsEl.replaceChildren(p);
    return;
  }
  const byPlatform = new Map();
  for (const a of live) {
    if (!byPlatform.has(a.platform)) byPlatform.set(a.platform, []);
    byPlatform.get(a.platform).push(a);
  }
  platformsEl.replaceChildren(
    ...[...byPlatform.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))
      .map(([platform, list]) => {
        const div = document.createElement('div');
        div.className = 'platform';
        const h = document.createElement('h3');
        h.textContent = platform;
        const ul = document.createElement('ul');
        for (const a of list.slice(0, 4)) {
          const li = document.createElement('li');
          li.className = 'arrival';
          li.innerHTML =
            '<span class="swatch"></span><span class="dest"></span><span class="mins"></span><span class="where"></span>';
          const swatch = /** @type {HTMLElement} */ (li.querySelector('.swatch'));
          swatch.style.background = COLOURS[a.line] ?? '#1a1c1f';
          li.querySelector('.dest').textContent = a.dest;
          const mins = li.querySelector('.mins');
          mins.textContent = minutes(a.time);
          mins.classList.toggle('due', mins.textContent === 'Due');
          li.querySelector('.where').textContent = [a.lineName, a.where]
            .filter(Boolean)
            .join(' · ');
          ul.append(li);
        }
        div.append(h, ul);
        return div;
      }),
  );
}

function renderModes() {
  const lines = state.lines ?? [];
  const chips = [['all', 'All'], ...modes().map((m) => [m, MODES[m]])];
  if (!chips.some(([m]) => m === state.filter)) state.filter = 'all';
  modesEl.replaceChildren(
    ...chips.map(([mode, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      const bad = lines.filter((l) => (mode === 'all' || l.mode === mode) && l.status.bad).length;
      b.textContent = bad > 0 ? `${label} ${bad}` : label;
      b.setAttribute('aria-pressed', String(state.filter === mode));
      b.setAttribute('aria-label', `${label}, ${bad} with problems`);
      b.addEventListener('click', () => {
        state.filter = mode;
        renderModes();
        renderLines();
        dash.storage
          .set('filter', mode)
          .catch((err) => dash.log('could not save filter:', err?.code ?? err));
      });
      return b;
    }),
  );
}

function renderLines() {
  if (state.lines === null) {
    linesEl.replaceChildren();
    return;
  }
  const shown = state.lines.filter((l) => state.filter === 'all' || l.mode === state.filter);
  if (shown.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'TfL sent no lines for this mode.';
    linesEl.replaceChildren(li);
    return;
  }
  linesEl.replaceChildren(
    ...shown.map((l) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'line';
      b.setAttribute('aria-expanded', String(state.open === l.id));
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = COLOURS[l.id] ?? '#1a1c1f';
      const name = document.createElement('span');
      name.className = 'dest';
      name.textContent = l.name;
      const status = document.createElement('span');
      status.className = l.status.bad ? 'status bad' : 'status';
      status.textContent = l.status.text;
      b.append(swatch, name, status);
      if (state.open === l.id) {
        const reason = document.createElement('span');
        reason.className = 'reason';
        if (l.details.length === 0) reason.textContent = 'No details from TfL.';
        for (const d of l.details) {
          reason.append(d.reason);
          if (d.periods.length > 0) {
            const small = document.createElement('small');
            small.textContent = d.periods.join('; ');
            reason.append(small);
          }
        }
        b.append(reason);
      }
      b.addEventListener('click', () => {
        state.open = state.open === l.id ? '' : l.id;
        renderLines();
      });
      li.append(b);
      return li;
    }),
  );
}

function render() {
  clearTimeout(timer);
  renderArrivals();
  renderModes();
  renderLines();
  timer = setTimeout(render, 15000);
}

async function start() {
  try {
    const saved = await dash.storage.get('filter');
    if (typeof saved === 'string') state.filter = saved;
  } catch (err) {
    dash.log('could not read filter:', err?.code ?? err);
  }
  render();
  dash.refresh(180, load);
}

dash.onProps(() => {
  state.statusAt = 0;
  state.arrivals = [];
  state.arrivalsAt = 0;
  void load();
});
void start();
