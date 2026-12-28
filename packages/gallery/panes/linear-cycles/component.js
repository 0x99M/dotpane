// A Linear team's current cycle every 5 minutes: how much is done against how much time has
// gone, the scope split into done, started and to do, and the days left. One GraphQL call.
const API = 'https://api.linear.app/graphql';
const HEADERS = { authorization: '{{secrets.LINEAR_KEY}}', 'content-type': 'application/json' };
const QUERY = `query { teams(first: 25) { nodes { id key name
  activeCycle { id number name startsAt endsAt progress
    scopeHistory completedScopeHistory inProgressScopeHistory issueCountHistory completedIssueCountHistory }
} } }`;
const DAY = 86_400_000;

const msg = document.getElementById('msg');
const view = document.getElementById('cycle');
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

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

const last = (a) => (Array.isArray(a) && a.length > 0 ? Number(a.at(-1)) || 0 : 0);
const pct = (x) => `${Math.round(Math.min(Math.max(x, 0), 1) * 100)}%`;

function meter(share, cls, label) {
  const m = el('span', 'meter');
  m.setAttribute('role', 'progressbar');
  m.setAttribute('aria-label', label);
  m.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  const fill = el('span', cls);
  fill.style.width = pct(share);
  m.append(fill);
  return m;
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch(API, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ query: QUERY }),
    });
    if (res.status === 401 || res.status === 403)
      return show('Linear did not accept the API key. Check it in settings.');
    const data = /** @type {any} */ (await res.json());
    if (Array.isArray(data.errors) && data.errors.length > 0)
      return show(`Linear: ${String(data.errors[0]?.message ?? 'the query failed')}`);
    if (!res.ok) return show(`Linear answered ${res.status}.`);
    const teams = (data.data?.teams?.nodes ?? []).filter(Boolean);
    const wanted = String(dash.props.team ?? '')
      .trim()
      .toUpperCase();
    const team = wanted
      ? teams.find((t) => String(t.key ?? '').toUpperCase() === wanted)
      : teams.find((t) => t.activeCycle);
    if (!team) {
      view.replaceChildren();
      return show(
        wanted ? `No team with the key ${wanted}.` : 'None of your teams has a cycle running.',
      );
    }
    const c = team.activeCycle;
    if (!c) {
      view.replaceChildren();
      return show(`${String(team.name ?? team.key)} has no cycle running.`);
    }
    const start = Date.parse(c.startsAt);
    const end = Date.parse(c.endsAt);
    const elapsed = (Date.now() - start) / Math.max(end - start, 1);
    const left = Math.ceil((end - Date.now()) / DAY);
    const scope = last(c.scopeHistory);
    const done = last(c.completedScopeHistory);
    const started = last(c.inProgressScopeHistory);
    const issues = last(c.issueCountHistory);
    const issuesDone = last(c.completedIssueCountHistory);
    const progress = Math.min(Math.max(Number(c.progress) || 0, 0), 1);

    const head = el('div', 'head');
    head.append(
      el(
        'strong',
        '',
        `${String(team.key ?? '')} · ${c.name ? String(c.name) : `Cycle ${String(c.number ?? '')}`}`,
      ),
      el('span', 'side', `${dayFormat.format(start)} – ${dayFormat.format(end)}`),
    );
    const big = el('div', 'big-row');
    big.append(
      el('span', 'big', pct(progress)),
      el('span', 'side', `done · ${Number.isFinite(left) ? `${Math.max(left, 0)} days left` : ''}`),
    );
    const rows = el('div', 'meters');
    rows.append(
      el('span', 'label', 'Work'),
      meter(progress, 'lime', 'Work done'),
      el('span', 'side', pct(progress)),
      el('span', 'label', 'Time'),
      meter(elapsed, '', 'Time gone'),
      el('span', 'side', pct(elapsed)),
    );
    const split = el('div', 'split');
    split.setAttribute('role', 'img');
    split.setAttribute('aria-label', `Scope ${scope}: ${done} done, ${started} started`);
    for (const [n, cls] of [
      [done, 'done'],
      [started, 'started'],
      [Math.max(scope - done - started, 0), 'todo'],
    ]) {
      const part = el('span', String(cls));
      part.style.flexGrow = String(n);
      split.append(part);
    }
    const legend = el(
      'p',
      'msg',
      `${done} done · ${started} started · ${Math.max(scope - done - started, 0)} to do (points) · ${issuesDone} of ${issues} issues closed`,
    );
    const pace = progress + 0.05 >= elapsed ? 'On pace.' : 'Behind the clock.';
    view.replaceChildren(head, big, rows, split, legend, el('p', 'msg pace', pace));
  } catch (err) {
    dash.log('Linear call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Linear API key in settings.');
    show(`Could not reach Linear (${String(err.code ?? 'error')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
