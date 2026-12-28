// A Linear team's cycles: the running one as a burn-up (scope, completed, ideal line), the work per
// person, the next cycle's plan and the last cycles' velocity. The team list is read once an
// hour; the chosen team's cycles every 5 minutes, one GraphQL call each.
const API = 'https://api.linear.app/graphql';
const HEADERS = { authorization: '{{secrets.LINEAR_KEY}}', 'content-type': 'application/json' };
const TEAMS = 'query { teams(first: 25) { nodes { id key name } } }';
const TEAM = `query ($id: String!, $since: DateTimeOrDuration!) { team(id: $id) { id key name
  activeCycle { id number name startsAt endsAt progress
    scopeHistory completedScopeHistory inProgressScopeHistory issueCountHistory completedIssueCountHistory
    issues(first: 150) { nodes { estimate state { type } assignee { id displayName } } } }
  next: cycles(first: 1, filter: { isNext: { eq: true } }) { nodes { id number name startsAt endsAt
    issues(first: 50) { nodes { identifier title estimate assignee { displayName } } } } }
  past: cycles(first: 8, filter: { isPast: { eq: true }, endsAt: { gt: $since } }) { nodes { id number name
    endsAt scopeHistory completedScopeHistory } }
} }`;
const SVG_NS = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;

const msg = document.getElementById('msg');
const views = {
  burn: document.getElementById('view-burn'),
  people: document.getElementById('view-people'),
  next: document.getElementById('view-next'),
};
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const picker = /** @type {HTMLSelectElement} */ (document.getElementById('team'));
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

let teams = [];
let teamsAt = 0;
let team = null;
let tab = 'burn';

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function option(text, value) {
  const o = el('option', '', text);
  o.value = value;
  return o;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const nums = (a) => (Array.isArray(a) ? a.map((v) => Number(v) || 0) : []);
const last = (a) => nums(a).at(-1) ?? 0;
const pct = (x) => `${Math.round(Math.min(Math.max(x, 0), 1) * 100)}%`;
const points = (i) => (Number.isFinite(i?.estimate) && i.estimate > 0 ? i.estimate : 1);
const cycleName = (c) => (c?.name ? String(c.name) : `Cycle ${String(c?.number ?? '')}`);

async function gql(query, variables) {
  const res = await dash.fetch(API, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('Linear did not accept the API key. Check it in settings.');
  const data = /** @type {any} */ (await res.json());
  if (Array.isArray(data.errors) && data.errors.length > 0)
    throw new Error(`Linear: ${String(data.errors[0]?.message ?? 'the query failed')}`);
  if (!res.ok) throw new Error(`Linear answered ${res.status}.`);
  return data.data ?? {};
}

function burnUp(c) {
  const scope = nums(c.scopeHistory);
  const done = nums(c.completedScopeHistory);
  const start = Date.parse(c.startsAt);
  const end = Date.parse(c.endsAt);
  const days = Math.max(Math.round((end - start) / DAY), scope.length - 1, 1);
  const w = 320;
  const h = 110;
  const max = Math.max(...scope, ...done, 1) * 1.08;
  const x = (i) => ((i / days) * w).toFixed(1);
  const y = (v) => (h - (v / max) * h).toFixed(1);
  const line = (vals) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
  const chart = svg('svg', {
    viewBox: `0 0 ${w} ${h}`,
    preserveAspectRatio: 'none',
    class: 'burn',
  });
  chart.setAttribute('role', 'img');
  chart.setAttribute(
    'aria-label',
    `Burn-up of ${cycleName(c)}: ${last(c.completedScopeHistory)} of ${last(c.scopeHistory)} points done after ${done.length} days`,
  );
  if (done.length > 0)
    chart.append(
      svg('path', { class: 'area', d: `${line(done)} L${x(done.length - 1)},${h} L0,${h} Z` }),
    );
  chart.append(
    svg('path', { class: 'ideal', d: `M0,${h} L${w},${y(scope.at(-1) ?? 0)}` }),
    svg('path', { class: 'scope', d: line(scope) }),
    svg('path', { class: 'done', d: line(done) }),
  );
  const today = Math.min((Date.now() - start) / DAY, days);
  chart.append(svg('line', { class: 'today', x1: x(today), x2: x(today), y1: 0, y2: h }));
  return chart;
}

function renderBurn() {
  const c = team?.activeCycle;
  if (!c) return views.burn.replaceChildren(el('p', 'msg', 'No cycle is running for this team.'));
  const start = Date.parse(c.startsAt);
  const end = Date.parse(c.endsAt);
  const left = Math.ceil((end - Date.now()) / DAY);
  const elapsed = (Date.now() - start) / Math.max(end - start, 1);
  const progress = Math.min(Math.max(Number(c.progress) || 0, 0), 1);
  const head = el('div', 'head');
  head.append(
    el('strong', '', `${cycleName(c)} · ${pct(progress)} done`),
    el(
      'span',
      'side',
      `${dayFormat.format(start)} – ${dayFormat.format(end)} · ${Math.max(left, 0)} days left`,
    ),
  );
  const legend = el('div', 'legend');
  for (const [cls, label] of [
    ['scope', `Scope ${last(c.scopeHistory)}`],
    ['done', `Completed ${last(c.completedScopeHistory)}`],
    ['ideal', 'Ideal'],
  ]) {
    const k = el('span', 'key');
    k.append(el('span', `swatch ${cls}`), label);
    legend.append(k);
  }
  const note = el(
    'p',
    'msg',
    `${last(c.inProgressScopeHistory)} points started · ${last(c.completedIssueCountHistory)} of ${last(c.issueCountHistory)} issues closed · ${progress + 0.05 >= elapsed ? 'on pace' : 'behind the clock'}`,
  );
  views.burn.replaceChildren(head, burnUp(c), legend, note);
}

function renderPeople() {
  const c = team?.activeCycle;
  const issues = (c?.issues?.nodes ?? []).filter((i) => i && i.state?.type !== 'canceled');
  if (issues.length === 0)
    return views.people.replaceChildren(el('p', 'msg', 'No issues in the running cycle.'));
  const by = new Map();
  for (const i of issues) {
    const name = String(i.assignee?.displayName ?? '') || 'Unassigned';
    const row = by.get(name) ?? { name, done: 0, started: 0, todo: 0, count: 0 };
    const kind =
      i.state?.type === 'completed' ? 'done' : i.state?.type === 'started' ? 'started' : 'todo';
    row[kind] += points(i);
    row.count += 1;
    by.set(name, row);
  }
  const rows = [...by.values()].sort(
    (a, b) => b.done + b.started + b.todo - (a.done + a.started + a.todo),
  );
  const top = Math.max(...rows.map((r) => r.done + r.started + r.todo), 1);
  const ul = el('ul');
  ul.append(
    ...rows.map((r) => {
      const li = el('li');
      const total = r.done + r.started + r.todo;
      const bar = el('span', 'split sub');
      bar.style.width = `${((total / top) * 100).toFixed(1)}%`;
      bar.setAttribute('role', 'img');
      bar.setAttribute(
        'aria-label',
        `${r.name}: ${r.done} done, ${r.started} started, ${r.todo} to do`,
      );
      for (const k of ['done', 'started', 'todo']) {
        const s = el('span', k);
        s.style.flexGrow = String(r[k]);
        bar.append(s);
      }
      li.append(
        el('span', 'dot'),
        priv(el('span', 'name', r.name)),
        el('span', 'side', `${r.done}/${total} pts · ${r.count} issue${r.count === 1 ? '' : 's'}`),
        bar,
      );
      return li;
    }),
  );
  views.people.replaceChildren(
    el('p', 'msg', 'Points per person (an issue without an estimate counts as 1).'),
    ul,
  );
}

function renderNext() {
  const parts = [];
  const n = team?.next?.nodes?.[0];
  if (n) {
    const start = Date.parse(n.startsAt);
    const issues = (n.issues?.nodes ?? []).filter(Boolean);
    const planned = issues.reduce((s, i) => s + points(i), 0);
    const head = el('div', 'head');
    head.append(
      el('strong', '', `Next: ${cycleName(n)}`),
      el(
        'span',
        'side',
        `starts ${dayFormat.format(start)} · in ${Math.max(Math.ceil((start - Date.now()) / DAY), 0)} days`,
      ),
    );
    parts.push(head, el('p', 'msg', `${issues.length} issues planned · ${planned} points`));
    const ul = el('ul');
    ul.append(
      ...issues.slice(0, 12).map((i) => {
        const li = el('li');
        const name = priv(el('span', 'name'));
        name.append(el('span', 'key', String(i.identifier ?? '')), String(i.title ?? ''));
        li.append(
          el('span', 'dot'),
          name,
          el(
            'span',
            'side',
            `${Number.isFinite(i.estimate) ? `${i.estimate} pt` : ''} ${String(i.assignee?.displayName ?? '')}`.trim(),
          ),
        );
        return li;
      }),
    );
    parts.push(ul);
  } else parts.push(el('p', 'msg', 'No next cycle planned yet.'));
  const past = (team?.past?.nodes ?? [])
    .filter(Boolean)
    .sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt))
    .slice(-6);
  if (past.length > 0) {
    const done = past.map((c) => last(c.completedScopeHistory));
    const avg = done.reduce((a, b) => a + b, 0) / done.length;
    parts.push(el('h3', '', `Velocity · ${Math.round(avg)} points a cycle on average`));
    const top = Math.max(...past.map((c) => last(c.scopeHistory)), ...done, 1);
    const chart = el('div', 'velocity');
    chart.setAttribute('role', 'img');
    chart.setAttribute(
      'aria-label',
      `Completed points per cycle: ${past.map((c, i) => `${cycleName(c)} ${done[i]}`).join(', ')}`,
    );
    past.forEach((c, i) => {
      const col = el('div', 'col');
      const bar = el('span', 'bar');
      bar.style.height = `${((done[i] / top) * 100).toFixed(1)}%`;
      const ghost = el('span', 'ghost');
      ghost.style.height = `${((last(c.scopeHistory) / top) * 100).toFixed(1)}%`;
      const box = el('div', 'stack');
      box.append(ghost, bar);
      col.append(box, el('span', 'tick', String(c.number ?? '')));
      chart.append(col);
    });
    parts.push(chart);
  }
  views.next.replaceChildren(...parts);
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const [key, v] of Object.entries(views)) v.hidden = key !== tab;
  renderBurn();
  renderPeople();
  renderNext();
}

async function load() {
  msg.hidden = true;
  try {
    if (Date.now() - teamsAt > 3_600_000) {
      const data = await gql(TEAMS, {});
      teams = (data.teams?.nodes ?? []).filter(Boolean);
      teamsAt = Date.now();
      const wanted = String(dash.props.team ?? '')
        .trim()
        .toUpperCase();
      const chosen =
        picker.value || teams.find((t) => String(t.key ?? '').toUpperCase() === wanted)?.id;
      picker.replaceChildren(
        ...teams.map((t) =>
          option(`${String(t.key ?? '')} · ${String(t.name ?? '')}`, String(t.id)),
        ),
      );
      if (chosen) picker.value = chosen;
    }
    if (!picker.value) return show('Your Linear key sees no teams.');
    const since = new Date(Date.now() - 120 * DAY).toISOString();
    const data = await gql(TEAM, { id: picker.value, since });
    team = data.team ?? null;
    if (!team) return show('Linear could not find that team.');
    render();
  } catch (err) {
    dash.log('Linear call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Linear API key in settings.');
    show(err.code ? `Could not reach Linear (${String(err.code)}).` : String(err.message));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'burn';
    if (team) render();
  });
picker.addEventListener('change', () => void load());
dash.refresh(300, load);
dash.onProps(() => {
  teamsAt = 0;
  picker.value = '';
  void load();
});
