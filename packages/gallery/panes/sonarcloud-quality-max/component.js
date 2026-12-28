// Up to five SonarQube Cloud projects every hour (gate and main measures, one call each), and a
// history chart of one measure for the picked project from its analyses over 30 days to a year.
const note = document.getElementById('note');
const KEY = /^[\w.:-]+$/u;
const API = 'https://sonarcloud.io/api';
const HEADERS = { authorization: 'Bearer {{secrets.SONAR_TOKEN}}' };
const METRICS = [
  'alert_status',
  'bugs',
  'vulnerabilities',
  'code_smells',
  'coverage',
  'duplicated_lines_density',
];
const CHART = {
  Coverage: { key: 'coverage', pct: true, better: 1 },
  'Code smells': { key: 'code_smells', pct: false, better: -1 },
  Bugs: { key: 'bugs', pct: false, better: -1 },
  Vulnerabilities: { key: 'vulnerabilities', pct: false, better: -1 },
  Duplication: { key: 'duplicated_lines_density', pct: true, better: -1 },
};
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: '2-digit' });

/** @type {{ key: string, name: string, m: Record<string, string>, error: string }[]} */
let projects = [];
let picked = '';
let seq = 0;

function problem(status, key) {
  const where = key ? ` for ${key}` : '';
  if (status === 401) return 'SonarQube Cloud answered 401 — check the token';
  if (status === 403) return `SonarQube Cloud answered 403${where} — no access`;
  if (status === 404) return `SonarQube Cloud answered 404${where} — check the key`;
  if (status === 429) return 'SonarQube Cloud answered 429 — too many calls, trying again later';
  return `SonarQube Cloud answered ${String(status)}${where}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a SonarQube Cloud token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'SonarQube Cloud took too long to answer';
    default:
      return err?.code
        ? `Could not reach SonarQube Cloud (${String(err.code)})`
        : 'Could not read SonarQube Cloud’s answer';
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(v, pct) {
  const n = Number(v);
  if (v === undefined || !Number.isFinite(n)) return '–';
  return pct ? `${n.toFixed(1)}%` : compact.format(n);
}

function renderRows() {
  const order = { ERROR: 0, WARN: 1, OK: 2 };
  const sorted = [...projects].sort(
    (a, b) => (order[a.m.alert_status] ?? 3) - (order[b.m.alert_status] ?? 3),
  );
  document.getElementById('rows').replaceChildren(
    ...sorted.map((p) => {
      const tr = el('tr', p.key === picked ? 'on' : '');
      const th = el('th');
      th.setAttribute('scope', 'row');
      const b = /** @type {HTMLButtonElement} */ (el('button', 'name', p.name));
      b.type = 'button';
      b.title = p.key;
      b.setAttribute('aria-pressed', String(p.key === picked));
      b.addEventListener('click', () => {
        if (p.error || p.key === picked) return;
        picked = p.key;
        renderRows();
        void history();
      });
      th.append(b);
      tr.append(th);
      if (p.error) {
        const td = el('td', 'err', p.error);
        td.setAttribute('colspan', '6');
        tr.append(td);
        return tr;
      }
      const s = p.m.alert_status;
      const gate = el('td');
      gate.append(
        el(
          'span',
          `gate ${s === 'OK' ? 'ok' : s === 'ERROR' ? 'fail' : 'none'}`,
          s === 'OK' ? 'Passed' : s === 'ERROR' ? 'Failed' : '–',
        ),
      );
      tr.append(
        gate,
        el('td', 'num', show(p.m.bugs, false)),
        el('td', 'num', show(p.m.vulnerabilities, false)),
        el('td', 'num', show(p.m.code_smells, false)),
        el('td', 'num', show(p.m.coverage, true)),
        el('td', 'num', show(p.m.duplicated_lines_density, true)),
      );
      return tr;
    }),
  );
  const failed = projects.filter((p) => p.m.alert_status === 'ERROR').length;
  document.getElementById('summary').textContent = projects.length
    ? `${String(projects.length - failed)} of ${String(projects.length)} gates passed`
    : '';
}

function clearChart(text) {
  document.getElementById('line').setAttribute('points', '');
  document.getElementById('area').setAttribute('d', '');
  document.getElementById('y-high').textContent = '';
  document.getElementById('y-low').textContent = '';
  document.getElementById('delta').textContent = '';
  document.getElementById('chart').setAttribute('aria-label', text || 'No history');
  document.getElementById('range').textContent = text;
}

async function history() {
  const mine = ++seq;
  const which = CHART[String(dash.props.metric)] ?? CHART.Coverage;
  const label =
    String(dash.props.metric ?? 'Coverage') in CHART ? String(dash.props.metric) : 'Coverage';
  const days = Number.parseInt(String(dash.props.period ?? '90'), 10) || 90;
  const project = projects.find((p) => p.key === picked);
  document.getElementById('pick').textContent = project?.name ?? '–';
  document.getElementById('metric').textContent = `${label.toLowerCase()}, ${String(days)} days`;
  if (!project) return clearChart('');
  clearChart('Loading history…');
  const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  try {
    const res = await dash.fetch(
      `${API}/measures/search_history?component=${encodeURIComponent(picked)}&metrics=${which.key}&from=${from}&ps=1000`,
      { headers: HEADERS, cache: 1800 },
    );
    if (mine !== seq) return;
    if (!res.ok) return clearChart(problem(res.status, ''));
    /** @type {any} */
    const body = await res.json();
    if (mine !== seq) return;
    const hist = body?.measures?.find?.((x) => x?.metric === which.key)?.history;
    const points = (Array.isArray(hist) ? hist : [])
      .map((h) => ({
        t: Date.parse(String(h?.date ?? '').replace(/\+0000$/u, 'Z')),
        v: Number(h?.value),
      }))
      .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v) && p.v >= 0)
      .sort((a, b) => a.t - b.t);
    if (points.length < 2) return clearChart('Fewer than two analyses in this period.');
    const values = points.map((p) => p.v);
    let low = Math.min(...values);
    let high = Math.max(...values);
    if (high - low < (which.pct ? 1 : 2)) {
      low -= which.pct ? 0.5 : 1;
      high += which.pct ? 0.5 : 1;
    }
    low = Math.max(0, low);
    const t0 = points[0].t;
    const span = Math.max(points[points.length - 1].t - t0, 1);
    const pts = points
      .map(
        (p) =>
          `${(((p.t - t0) / span) * 300).toFixed(1)},${(98 - ((p.v - low) / (high - low)) * 94).toFixed(1)}`,
      )
      .join(' ');
    document.getElementById('line').setAttribute('points', pts);
    document
      .getElementById('area')
      .setAttribute('d', `M0,100 L${pts.replaceAll(' ', ' L')} L300,100 Z`);
    document.getElementById('y-high').textContent = show(high, which.pct);
    document.getElementById('y-low').textContent = show(low, which.pct);
    const change = values[values.length - 1] - values[0];
    const delta = document.getElementById('delta');
    const good = change * which.better > 0;
    delta.textContent = `${change >= 0 ? '+' : '−'}${which.pct ? Math.abs(change).toFixed(1) : fmt.format(Math.abs(change))}${which.pct ? ' pts' : ''}`;
    delta.className = `delta${Math.abs(change) < 0.05 ? '' : good ? ' up' : ' down'}`;
    document
      .getElementById('chart')
      .setAttribute(
        'aria-label',
        `${label} of ${project.name} from ${day.format(t0)}: ${show(values[0], which.pct)} to ${show(values[values.length - 1], which.pct)} over ${String(points.length)} analyses`,
      );
    document.getElementById('range').textContent =
      `${day.format(t0)} – ${day.format(points[points.length - 1].t)} · ${String(points.length)} analyses`;
  } catch (err) {
    if (mine === seq) clearChart(failure(err));
  }
}

async function load() {
  const keys = [
    ...new Set(
      (Array.isArray(dash.props.projects) ? dash.props.projects : [])
        .map((k) => String(k).trim())
        .filter((k) => KEY.test(k)),
    ),
  ].slice(0, 5);
  if (keys.length === 0) {
    projects = [];
    renderRows();
    clearChart('');
    note.textContent = 'Add project keys in the pane settings';
    return;
  }
  try {
    projects = await Promise.all(
      keys.map(async (key) => {
        const res = await dash.fetch(
          `${API}/measures/component?component=${encodeURIComponent(key)}&metricKeys=${METRICS.join(',')}`,
          { headers: HEADERS },
        );
        if (!res.ok) return { key, name: key, m: {}, error: problem(res.status, '') };
        /** @type {any} */
        const body = await res.json();
        /** @type {Record<string, string>} */
        const m = {};
        for (const x of Array.isArray(body?.component?.measures) ? body.component.measures : [])
          if (x?.metric && x.value !== undefined) m[String(x.metric)] = String(x.value);
        return { key, name: String(body?.component?.name ?? key), m, error: '' };
      }),
    );
    const ok = projects.filter((p) => !p.error);
    if (!ok.some((p) => p.key === picked))
      picked = (ok.find((p) => p.m.alert_status === 'ERROR') ?? ok[0])?.key ?? '';
    renderRows();
    note.textContent = `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    await history();
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
