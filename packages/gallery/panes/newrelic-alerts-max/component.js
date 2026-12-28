// Every 5 minutes one NerdGraph call: open alert issues, alerting entities by health and a NRQL
// time series for the chart. Ack and Resolve run New Relic's issue mutations after a second click.
const HOSTS = { US: 'api.newrelic.com', EU: 'api.eu.newrelic.com' };
const PRIORITY = { CRITICAL: ['bad', 0], HIGH: ['bad', 1], MEDIUM: ['warn', 2], LOW: ['info', 3] };
const SEVERITY = { CRITICAL: ['bad', 0], WARNING: ['warn', 1], NOT_ALERTING: ['ok', 2] };
const SVG = 'http://www.w3.org/2000/svg';
const QUERY = `query ($id: Int!, $start: EpochMilliseconds!, $end: EpochMilliseconds!, $nrql: Nrql!, $search: String!) {
  actor {
    account(id: $id) {
      name
      aiIssues {
        issues(filter: { states: [CREATED, ACTIVATED], timeWindow: { startTime: $start, endTime: $end } }) {
          issues { issueId title priority state activatedAt createdAt acknowledgedAt acknowledgedBy entityNames totalIncidents }
        }
      }
      nrql(query: $nrql) { results }
    }
    entitySearch(query: $search, sortBy: [ALERT_SEVERITY, NAME]) {
      count
      results { entities { guid name domain type reporting ... on AlertableEntityOutline { alertSeverity } } }
    }
  }
}`;
const MUTATION = {
  ack: 'mutation ($id: Int!, $issue: ID!) { aiIssuesAckIssue(accountId: $id, issueId: $issue) { error result { action issueId } } }',
  resolve:
    'mutation ($id: Int!, $issue: ID!) { aiIssuesResolveIssue(accountId: $id, issueId: $issue) { error result { action issueId } } }',
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
let firstAccount = null;
let current = 0;
let account = null;
let entities = [];
let entityCount = 0;
let nrqlError = '';
let tab = 'issues';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t <= 0) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function num(v) {
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100 || Number.isInteger(v)) return String(Math.round(v));
  return v.toFixed(2);
}

function why(err) {
  dash.log('New Relic call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your New Relic user key in settings.';
  return err.code ? `Could not reach New Relic (${String(err.code)}).` : String(err.message);
}

const host = () => HOSTS[String(dash.props.region)] ?? HOSTS.US;
const rank = (i) => PRIORITY[i?.priority]?.[1] ?? 4;
const sevRank = (e) => SEVERITY[e?.alertSeverity]?.[1] ?? 3;
const title = (i) => (Array.isArray(i.title) ? i.title : [i.title]).filter(Boolean).map(String);

async function graph(query, variables) {
  const res = await dash.fetch(`https://${host()}/graphql`, {
    method: 'POST',
    headers: {
      'API-Key': '{{secrets.NEW_RELIC_API_KEY}}',
      'content-type': 'application/json',
      'nerd-graph-unsafe-experimental-opt-in': 'AiIssues',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403)
    throw new Error(`New Relic answered ${res.status}. Check the user key and data center.`);
  if (!res.ok) throw new Error(`New Relic answered ${res.status}.`);
  const body = /** @type {any} */ (await res.json());
  return { data: body?.data ?? {}, errors: Array.isArray(body?.errors) ? body.errors : [] };
}

async function accountId() {
  const typed = Number.parseInt(String(dash.props.accountId ?? '').trim(), 10);
  if (Number.isFinite(typed) && typed > 0) return typed;
  if (firstAccount) return firstAccount;
  const { data } = await graph('{ actor { accounts { id name } } }', {});
  const accounts = Array.isArray(data.actor?.accounts) ? data.actor.accounts : [];
  firstAccount = Number(accounts[0]?.id) || null;
  if (!firstAccount) throw new Error('Your key sees no accounts. Set an account ID in settings.');
  return firstAccount;
}

function nrqlText() {
  let q = String(dash.props.nrql ?? '').trim() || 'SELECT count(*) FROM Transaction';
  if (!/\bSINCE\b/iu.test(q)) q += ` SINCE ${String(dash.props.since || '6 hours')} ago`;
  if (!/\bTIMESERIES\b/iu.test(q)) q += ' TIMESERIES';
  return q;
}

function series() {
  const rows = Array.isArray(account?.nrql?.results) ? account.nrql.results : [];
  const key = Object.keys(rows[0] ?? {}).find(
    (k) => !/^(begin|end)TimeSeconds$/u.test(k) && typeof rows[0][k] === 'number',
  );
  if (!key) return { key: '', points: [] };
  const points = rows
    .map((r) => [Number(r.beginTimeSeconds) * 1000, Number(r[key])])
    .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
  return { key, points };
}

function drawChart() {
  const chart = document.getElementById('chart');
  const { key, points } = series();
  const label = String(dash.props.nrql ?? '').trim() || 'NRQL';
  document.getElementById('chart-title').textContent = nrqlError || label;
  const caption = svg('title', {});
  caption.textContent = `${label}: ${points.length} points`;
  chart.replaceChildren(caption);
  chart.setAttribute('aria-label', `Chart of ${label}`);
  if (points.length < 2) {
    document.getElementById('chart-stats').textContent = nrqlError ? '' : 'No data in range';
    return;
  }
  const values = points.map((p) => p[1]);
  const max = Math.max(...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const t0 = points[0][0];
  const tw = points[points.length - 1][0] - t0 || 1;
  const xy = points.map(([t, v]) => [((t - t0) / tw) * 300, 62 - ((v - min) / span) * 58]);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  chart.append(
    svg('path', { class: 'area', d: `${line}L300 64L0 64Z` }),
    svg('path', { class: 'line', d: line }),
  );
  const top = values.indexOf(max);
  chart.append(svg('circle', { class: 'dot-hi', cx: xy[top][0], cy: xy[top][1], r: 2.5 }));
  document.getElementById('chart-stats').textContent =
    `${key} now ${num(values[values.length - 1])} · max ${num(max)}`;
}

async function act(issue, kind, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of list.querySelectorAll('button.act')) {
      const other = /** @type {HTMLButtonElement} */ (b);
      other.dataset.armed = 'false';
      other.textContent = other.dataset.label ?? '';
    }
    button.dataset.armed = 'true';
    button.textContent = kind === 'ack' ? 'Click again to ack' : 'Click again to resolve';
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const { data, errors } = await graph(MUTATION[kind], { id: current, issue: issue.issueId });
    const out = kind === 'ack' ? data.aiIssuesAckIssue : data.aiIssuesResolveIssue;
    if (!out || out.error || errors.length)
      throw new Error(
        `New Relic said no: ${String(out?.error ?? errors[0]?.message ?? 'unknown error')}`,
      );
    if (kind === 'ack') issue.acknowledgedAt = Date.now();
    else issue.resolved = true;
    note.textContent = `${kind === 'ack' ? 'Acknowledged' : 'Resolved'}: ${title(issue)[0] ?? 'issue'}.`;
  } catch (err) {
    note.textContent = why(err);
  }
  render();
}

function button(issue, kind, label) {
  const b = /** @type {HTMLButtonElement} */ (el('button', 'act', label));
  b.type = 'button';
  b.dataset.label = label;
  b.addEventListener('click', () => act(issue, kind, b));
  return b;
}

function issueRows(issues) {
  if (issues.length === 0) return [el('li', 'msg', 'No open issues. All quiet.')];
  return issues.slice(0, 60).map((i) => {
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = PRIORITY[i.priority]?.[0] ?? 'off';
    const names = title(i);
    const name = el('span', 'name', names[0] ?? 'Untitled issue');
    name.title = names.join('\n');
    li.append(dot, name, el('span', 'side', ago(i.activatedAt ?? i.createdAt)));
    const ents = (Array.isArray(i.entityNames) ? i.entityNames : []).map(String);
    const incidents = Number(i.totalIncidents) || 0;
    li.append(
      el(
        'span',
        'sub',
        [
          String(i.priority ?? '').toLowerCase(),
          i.state === 'CREATED' ? 'pending' : '',
          incidents > 1 ? `${incidents} incidents` : '',
          ents.slice(0, 2).join(', ') + (ents.length > 2 ? ` +${ents.length - 2}` : ''),
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    const row = el('span', 'sub row');
    if (i.acknowledgedAt) {
      const chip = el(
        'span',
        'chip',
        i.acknowledgedBy ? `Acked by ${String(i.acknowledgedBy)}` : 'Acked',
      );
      chip.dataset.tone = 'info';
      row.append(chip);
    } else row.append(button(i, 'ack', 'Ack'));
    row.append(button(i, 'resolve', 'Resolve'));
    li.append(row);
    return li;
  });
}

function entityRows() {
  if (entities.length === 0) return [el('li', 'msg', 'No alerting entities in this account.')];
  return [...entities]
    .sort((a, b) => sevRank(a) - sevRank(b) || String(a.name).localeCompare(String(b.name)))
    .slice(0, 100)
    .map((e) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = SEVERITY[e.alertSeverity]?.[0] ?? 'off';
      const sev = String(e.alertSeverity ?? 'unknown')
        .replace(/_/gu, ' ')
        .toLowerCase();
      li.append(
        dot,
        el('span', 'name', String(e.name ?? e.guid ?? 'Entity')),
        el('span', 'side', sev),
        el(
          'span',
          'sub',
          [
            [e.domain, e.type].filter(Boolean).map(String).join(' '),
            e.reporting === false ? 'not reporting' : 'reporting',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    });
}

function render() {
  const issues = (account?.aiIssues?.issues?.issues ?? []).filter(
    (i) => i && i.issueId && !i.resolved,
  );
  issues.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (Number(b.activatedAt ?? b.createdAt) || 0) - (Number(a.activatedAt ?? a.createdAt) || 0),
  );
  const troubled = entities.filter((e) => sevRank(e) < 2).length;
  document.getElementById('summary').textContent = [
    account?.name ? String(account.name) : '',
    `${issues.length} open`,
    troubled ? `${troubled} entities alerting` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('counts').replaceChildren(
    ...Object.keys(PRIORITY)
      .map((p) => [p, issues.filter((i) => i.priority === p).length])
      .filter(([, n]) => n > 0)
      .map(([p, n]) => {
        const chip = el('span', 'chip', `${p[0]}${p.slice(1).toLowerCase()} ${n}`);
        chip.dataset.tone = PRIORITY[p][0];
        return chip;
      }),
  );
  document.getElementById('issues-tab').textContent = `Issues · ${issues.length}`;
  document.getElementById('entities-tab').textContent =
    `Entities · ${entityCount || entities.length}`;
  drawChart();
  list.replaceChildren(...(tab === 'issues' ? issueRows(issues) : entityRows()));
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (b).dataset.tab ?? 'issues';
    for (const o of document.querySelectorAll('[data-tab]'))
      o.setAttribute('aria-selected', String(o === b));
    render();
  });

async function load() {
  msg.hidden = true;
  try {
    current = await accountId();
    const days = Math.min(30, Math.max(1, Number(dash.props.days) || 7));
    const end = Date.now();
    const { data, errors } = await graph(QUERY, {
      id: current,
      start: end - days * 86400000,
      end,
      nrql: nrqlText(),
      search: `accountId = ${current} AND alertSeverity IN ('CRITICAL', 'WARNING', 'NOT_ALERTING')`,
    });
    if (!data.actor?.account) {
      const first = errors[0]?.message;
      throw new Error(first ? `New Relic: ${String(first)}` : `No access to account ${current}.`);
    }
    account = data.actor.account;
    const found = data.actor.entitySearch;
    entities = (found?.results?.entities ?? []).filter((e) => e && (e.guid || e.name));
    entityCount = Number(found?.count) || 0;
    const nrqlErr = errors.find((e) => Array.isArray(e?.path) && e.path.includes('nrql'));
    nrqlError = nrqlErr ? `NRQL error: ${String(nrqlErr.message ?? 'check the query')}` : '';
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(300, load);
dash.onProps(() => {
  firstAccount = null;
  load();
});
