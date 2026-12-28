// A board of a GitLab.com project's open issues every 10 minutes: one column per chosen label plus
// Open for the rest. A card can move to another column (labels swap), go to you, or be closed.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const board = document.getElementById('board');
const note = document.getElementById('note');
const PROJECT = /^(\d+|[\w.-]+(\/[\w.-]+)+)$/u;
const HEX = /^#[0-9a-f]{6}$/iu;
const HEADERS = { authorization: 'Bearer {{secrets.GITLAB_TOKEN}}' };
const REST = '';

let base = '';
/** @type {string[]} */
let columns = [];
/** @type {any[]} */
let issues = [];
/** @type {Map<string, any>} */
let labelInfo = new Map();
/** @type {{ id: number, username: string } | null} */
let me = null;
let opened = 0;
let confirming = 0;
let total = NaN;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'GitLab answered 401 — check the token';
  if (status === 403) return 'GitLab answered 403 — the token needs the api scope and access';
  if (status === 404) return 'GitLab answered 404 — check the project path and token access';
  if (status === 429) return 'GitLab answered 429 — too many calls, trying again later';
  return `GitLab answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitLab token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitLab took too long to answer';
    default:
      return err?.code
        ? `Could not reach GitLab (${String(err.code)})`
        : 'Could not read GitLab’s answer';
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, cls, onClick) {
  const b = /** @type {HTMLButtonElement} */ (el('button', cls, text));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

const names = (i) =>
  (Array.isArray(i.labels) ? i.labels : [])
    .map((l) => String(typeof l === 'string' ? l : (l?.name ?? '')))
    .filter(Boolean);
const columnOf = (i) => columns.find((c) => names(i).includes(c)) ?? REST;
const short = (c) => (c === REST ? 'Open' : c.includes('::') ? c.split('::').pop() : c);

function paint(node, name) {
  const info = labelInfo.get(name);
  if (HEX.test(String(info?.color ?? ''))) node.style.background = info.color;
  if (HEX.test(String(info?.text_color ?? ''))) node.style.color = info.text_color;
}

async function update(issue, payload, done) {
  for (const b of board.querySelectorAll('button, select'))
    /** @type {HTMLButtonElement} */ (b).disabled = true;
  try {
    const res = await dash.fetch(`${base}/issues/${String(Number(issue.iid))}`, {
      method: 'PUT',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      render();
      return;
    }
    note.textContent = `${done} #${String(issue.iid)}`;
    opened = 0;
    confirming = 0;
    await load(true);
  } catch (err) {
    note.textContent = failure(err);
    render();
  }
}

async function assignToMe(issue) {
  try {
    if (!me) {
      const res = await dash.fetch('https://gitlab.com/api/v4/user', {
        headers: HEADERS,
        cache: 3600,
      });
      if (!res.ok) {
        note.textContent = problem(res.status);
        return;
      }
      /** @type {any} */
      const body = await res.json();
      if (typeof body?.id !== 'number') return;
      me = { id: body.id, username: String(body.username ?? 'you') };
    }
    const ids = (Array.isArray(issue.assignees) ? issue.assignees : [])
      .map((a) => a?.id)
      .filter((id) => typeof id === 'number');
    if (ids.includes(me.id)) {
      note.textContent = `#${String(issue.iid)} is already yours`;
      return;
    }
    await update(issue, { assignee_ids: [...ids, me.id] }, `Assigned to ${me.username}:`);
  } catch (err) {
    note.textContent = failure(err);
  }
}

function details(issue) {
  const box = el('div', 'details');
  if (confirming === issue.iid) {
    box.append(
      el('span', 'ask', `Close #${String(issue.iid)}?`),
      button('Close issue', 'act danger', () => update(issue, { state_event: 'close' }, 'Closed')),
      button('Cancel', 'act', () => {
        confirming = 0;
        render();
      }),
    );
    return box;
  }
  const here = columnOf(issue);
  const move = /** @type {HTMLSelectElement} */ (el('select', 'move'));
  move.setAttribute('aria-label', `Move #${String(issue.iid)} to`);
  const first = /** @type {HTMLOptionElement} */ (el('option', '', 'Move to…'));
  first.value = '\u0000';
  move.append(first);
  for (const c of [...columns, REST]) {
    if (c === here) continue;
    const o = /** @type {HTMLOptionElement} */ (el('option', '', short(c)));
    o.value = c;
    move.append(o);
  }
  move.addEventListener('change', () => {
    const to = move.value;
    if (to === '\u0000') return;
    const remove = names(issue).filter((n) => columns.includes(n) && n !== to);
    void update(
      issue,
      { add_labels: to, remove_labels: remove.join(',') },
      `Moved to ${short(to)}:`,
    );
  });
  box.append(
    move,
    button('Assign to me', 'act', () => assignToMe(issue)),
    button('Close…', 'act', () => {
      confirming = issue.iid;
      render();
    }),
  );
  return box;
}

function card(issue) {
  const li = el('li', 'card');
  const head = button('', 'card-head', () => {
    opened = opened === issue.iid ? 0 : issue.iid;
    confirming = 0;
    render();
  });
  head.setAttribute('aria-expanded', String(opened === issue.iid));
  const ctitle = el('span', 'ctitle', String(issue.title ?? ''));
  ctitle.dataset.dashPrivate = '';
  head.append(el('span', 'iid', `#${String(issue.iid)}`), ctitle);
  head.title = String(issue.title ?? '');
  const meta = el('div', 'cmeta');
  for (const n of names(issue)
    .filter((x) => !columns.includes(x) && !/^(devops|group|section|category)/iu.test(x))
    .slice(0, 2)) {
    const chip = el('span', 'label', n);
    paint(chip, n);
    meta.append(chip);
  }
  const who = (Array.isArray(issue.assignees) ? issue.assignees : [])
    .map((a) => String(a?.username ?? ''))
    .filter(Boolean);
  const whoEl = el(
    'span',
    'who',
    [who.length ? `→ ${who.join(', ')}` : '', ago(Date.parse(issue.updated_at))]
      .filter(Boolean)
      .join(' · '),
  );
  whoEl.dataset.dashPrivate = '';
  meta.append(whoEl);
  const url = String(issue.web_url ?? '');
  if (url.startsWith('https://gitlab.com/')) {
    const a = el('a', 'open', '↗');
    a.setAttribute('href', url);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    a.setAttribute('aria-label', `Open #${String(issue.iid)} on GitLab`);
    meta.append(a);
  }
  li.append(head, meta);
  if (opened === issue.iid) li.append(details(issue));
  return li;
}

function render() {
  const shown = dash.props.hideRest === true ? columns : [...columns, REST];
  board.replaceChildren(
    ...shown.map((c) => {
      const col = el('section', c === REST ? 'col rest' : 'col');
      const list = issues.filter((i) => columnOf(i) === c);
      const head = el('h2', 'col-head');
      const name = el('span', 'col-name', short(c));
      name.title = c === REST ? 'Issues without a column label' : c;
      if (c !== REST) {
        const dot = el('span', 'dot');
        paint(dot, c);
        head.append(dot);
      }
      head.append(name, el('span', 'col-count', String(list.length)));
      const ol = el('ol', 'cards');
      ol.setAttribute('aria-label', short(c));
      if (list.length === 0) ol.append(el('li', 'none', 'Nothing here'));
      else ol.append(...list.map(card));
      col.append(head, ol);
      return col;
    }),
  );
}

async function load(quiet = false) {
  const project = String(dash.props.project ?? '').trim();
  columns = [
    ...new Set(
      (Array.isArray(dash.props.columns) ? dash.props.columns : [])
        .map((c) => String(c).trim())
        .filter(Boolean),
    ),
  ].slice(0, 6);
  if (!PROJECT.test(project)) {
    note.textContent = 'Set the project path (group/project) or ID in the pane settings';
    return;
  }
  base = `https://gitlab.com/api/v4/projects/${encodeURIComponent(project)}`;
  try {
    const res = await dash.fetch(
      `${base}/issues?state=opened&order_by=updated_at&sort=desc&per_page=100&with_labels_details=true`,
      { headers: HEADERS },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    issues = (Array.isArray(body) ? body : []).filter((i) => i && typeof i.iid === 'number');
    labelInfo = new Map();
    for (const i of issues)
      for (const l of Array.isArray(i.labels) ? i.labels : [])
        if (l && typeof l === 'object' && l.name) labelInfo.set(String(l.name), l);
    total = Number(res.headers['x-total']);
    const onBoard = issues.filter((i) => columnOf(i) !== REST).length;
    document.getElementById('repo').textContent =
      `${project} · ${String(onBoard)} on the board${Number.isFinite(total) && total > issues.length ? ` · latest ${String(issues.length)} of ${String(total)}` : ''}`;
    if (!quiet)
      note.textContent = columns.length
        ? ''
        : 'Add column labels in the pane settings to build the board';
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(600, () => load());
dash.onProps(() => load());
