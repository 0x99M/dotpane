// A SonarQube Cloud project's quality gate and main measures every 30 minutes (two calls): passed
// or failed with the failing conditions in plain words, and tiles with ratings A to E.
const note = document.getElementById('note');
const gate = document.getElementById('gate');
const KEY = /^[\w.:-]+$/u;
const API = 'https://sonarcloud.io/api';
const HEADERS = { authorization: 'Bearer {{secrets.SONAR_TOKEN}}' };
const METRICS = [
  'bugs',
  'vulnerabilities',
  'code_smells',
  'security_hotspots',
  'coverage',
  'duplicated_lines_density',
  'ncloc',
  'reliability_rating',
  'security_rating',
  'sqale_rating',
];
const NAMES = {
  new_coverage: 'Coverage on new code',
  coverage: 'Coverage',
  new_duplicated_lines_density: 'Duplication on new code',
  duplicated_lines_density: 'Duplication',
  new_violations: 'New issues',
  open_issues: 'Open issues',
  new_reliability_rating: 'Reliability on new code',
  reliability_rating: 'Reliability rating',
  new_security_rating: 'Security on new code',
  security_rating: 'Security rating',
  new_maintainability_rating: 'Maintainability on new code',
  sqale_rating: 'Maintainability rating',
  new_security_hotspots_reviewed: 'Hotspots reviewed on new code',
  security_hotspots_reviewed: 'Hotspots reviewed',
  new_bugs: 'New bugs',
  new_vulnerabilities: 'New vulnerabilities',
  new_code_smells: 'New code smells',
  sca_severity_vulnerability: 'Dependency vulnerability risk',
  new_sca_severity_vulnerability: 'New dependency vulnerability risk',
  sca_severity_licensing: 'Dependency licence risk',
  new_sca_severity_licensing: 'New dependency licence risk',
  sca_count_malware: 'Malware in dependencies',
  new_sca_count_malware: 'New malware in dependencies',
};
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function problem(status) {
  if (status === 401) return 'SonarQube Cloud answered 401 — check the token';
  if (status === 403) return 'SonarQube Cloud answered 403 — the token cannot see this project';
  if (status === 404) return 'SonarQube Cloud answered 404 — check the project key';
  if (status === 429) return 'SonarQube Cloud answered 429 — too many calls, trying again later';
  return `SonarQube Cloud answered ${String(status)}`;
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

const isRating = (key) => key.endsWith('_rating');
const letter = (v) => 'ABCDE'[Math.min(4, Math.max(0, Math.round(Number(v)) - 1))] ?? '–';
const isPercent = (key) => /coverage|density|reviewed/u.test(key);

function value(key, v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '–';
  if (isRating(key)) return letter(n);
  if (isPercent(key)) return `${n.toFixed(1)}%`;
  return fmt.format(n);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  return body;
}

function tile(label, text, rating, title) {
  const li = el('li', 'tile');
  li.append(el('span', 'v', text), el('span', 'l', label));
  if (rating) {
    const r = el('span', `rating r${rating}`, rating);
    r.setAttribute('aria-label', `rating ${rating}`);
    li.append(r);
  }
  if (title) li.title = title;
  return li;
}

async function load() {
  const key = String(dash.props.project ?? '').trim();
  document.getElementById('name').textContent = key || 'Quality gate';
  if (!KEY.test(key)) {
    note.textContent = 'Set the project key in the pane settings';
    return;
  }
  try {
    const [status, measures] = await Promise.all([
      get(`${API}/qualitygates/project_status?projectKey=${encodeURIComponent(key)}`),
      get(
        `${API}/measures/component?component=${encodeURIComponent(key)}&metricKeys=${METRICS.join(',')}`,
      ),
    ]);
    const s = String(status?.projectStatus?.status ?? 'NONE');
    gate.className = `gate ${s === 'OK' ? 'ok' : s === 'ERROR' ? 'fail' : 'none'}`;
    gate.textContent = s === 'OK' ? 'Passed' : s === 'ERROR' ? 'Failed' : 'No gate result yet';
    const conditions = Array.isArray(status?.projectStatus?.conditions)
      ? status.projectStatus.conditions
      : [];
    document.getElementById('failing').replaceChildren(
      ...conditions
        .filter((c) => c && c.status === 'ERROR')
        .map((c) => {
          const k = String(c.metricKey ?? '');
          const name = NAMES[k] ?? k.replaceAll('_', ' ');
          const need = c.comparator === 'LT' ? '≥' : '≤';
          return el(
            'li',
            '',
            `${name}: ${value(k, c.actualValue)} · needs ${need} ${value(k, c.errorThreshold)}`,
          );
        }),
    );
    /** @type {Record<string, string>} */
    const m = {};
    for (const x of Array.isArray(measures?.component?.measures) ? measures.component.measures : [])
      if (x?.metric && x.value !== undefined) m[String(x.metric)] = String(x.value);
    document.getElementById('name').textContent = String(measures?.component?.name ?? key);
    const ncloc = Number(m.ncloc);
    document
      .getElementById('measures')
      .replaceChildren(
        tile(
          'Bugs',
          value('bugs', m.bugs),
          m.reliability_rating ? letter(m.reliability_rating) : '',
        ),
        tile(
          'Vulnerabilities',
          value('vulnerabilities', m.vulnerabilities),
          m.security_rating ? letter(m.security_rating) : '',
        ),
        tile(
          'Code smells',
          value('code_smells', m.code_smells),
          m.sqale_rating ? letter(m.sqale_rating) : '',
        ),
        tile('Hotspots', value('security_hotspots', m.security_hotspots), ''),
        tile('Coverage', value('coverage', m.coverage), ''),
        tile('Duplication', value('duplicated_lines_density', m.duplicated_lines_density), ''),
        tile(
          'Lines',
          Number.isFinite(ncloc) ? compact.format(ncloc) : '–',
          '',
          Number.isFinite(ncloc) ? `${fmt.format(ncloc)} lines of code` : '',
        ),
      );
    note.textContent = `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
