// This month of a YNAB plan, asked every 10 minutes with the user's personal access token:
// Ready to Assign and, per category, what is left and how much of the assignment is spent.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.ynab.com/v1';
const HEADERS = { authorization: 'Bearer {{secrets.YNAB_TOKEN}}' };
const SKIP_GROUPS = new Set([
  'Internal Master Category',
  'Credit Card Payments',
  'Hidden Categories',
]);
const MONTH = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
let plan = 'last-used';
let hideEmpty = true;

/** Prefers YNAB's own `<key>_formatted`; otherwise milliunits as a plain amount. */
function money(obj, key) {
  const formatted = obj?.[`${key}_formatted`];
  if (typeof formatted === 'string' && formatted !== '') return formatted;
  const v = obj?.[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) return '–';
  return (v / 1000).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

async function failure(res) {
  /** @type {any} */
  let body;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const detail = typeof body?.error?.detail === 'string' ? body.error.detail : '';
  if (res.status === 401) return 'YNAB answered 401 — check the token';
  if (res.status === 404) return 'YNAB answered 404 — check the plan id';
  if (res.status === 429) return 'YNAB allows 200 calls an hour — trying again later';
  return `YNAB answered ${res.status}${detail ? ` — ${detail}` : ''}`;
}

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your YNAB token in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'YNAB took too long — trying again soon';
  return `YNAB call failed (${code})`;
}

function row(c) {
  const li = el('li', 'cat');
  li.dataset.dashPrivate = '';
  const spent = Math.max(-(c.activity ?? 0), 0);
  const assigned = Math.max(c.budgeted ?? 0, 0);
  const negative = (c.balance ?? 0) < 0;
  if (negative) li.classList.add('negative');
  else if (assigned > 0 && spent >= assigned) li.classList.add('full');
  const share = assigned > 0 ? Math.min(spent / assigned, 1) : spent > 0 ? 1 : 0;
  const track = el('div', 'track');
  const fill = el('div', 'fill');
  fill.style.width = `${(share * 100).toFixed(1)}%`;
  track.append(fill);
  track.title = `Spent ${money({ v: spent }, 'v')} of ${money(c, 'budgeted')} assigned`;
  li.append(el('span', 'name', c.name), el('span', 'left', money(c, 'balance')), track);
  return li;
}

async function load() {
  const asked = plan;
  try {
    const res = await dash.fetch(`${API}/plans/${encodeURIComponent(asked)}/months/current`, {
      headers: HEADERS,
    });
    if (asked !== plan) return;
    if (!res.ok) return say(await failure(res), true);
    /** @type {any} */
    const body = await res.json();
    const month = body?.data?.month;
    if (!month) return say('YNAB sent no month', true);
    $('month').textContent = month.month ? MONTH.format(new Date(`${month.month}T00:00:00Z`)) : '';
    $('rta').textContent = money(month, 'to_be_budgeted');
    $('rta').parentElement.classList.toggle('negative', (month.to_be_budgeted ?? 0) < 0);
    /** @type {any[]} */
    const cats = (Array.isArray(month.categories) ? month.categories : []).filter(
      (c) =>
        !c.hidden &&
        !c.deleted &&
        !c.internal &&
        !SKIP_GROUPS.has(c.category_group_name) &&
        (!hideEmpty || c.budgeted || c.activity || c.balance),
    );
    const over = cats.filter((c) => (c.balance ?? 0) < 0).length;
    $('over').textContent = over ? `${over} overspent` : '';
    const nodes = [];
    let group = null;
    for (const c of cats) {
      if (c.category_group_name !== group) {
        group = c.category_group_name;
        nodes.push(el('li', 'group', group ?? 'Other'));
      }
      nodes.push(row(c));
    }
    $('list').replaceChildren(...nodes);
    const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(cats.length ? `Updated ${now}` : 'No categories with money in them this month');
  } catch (err) {
    if (asked === plan) say(err.code ? dashText(err.code) : 'Could not read the budget', true);
  }
}

function setProps(props) {
  const id = String(props.plan ?? '').trim();
  plan = /^[A-Za-z0-9-]{1,64}$/u.test(id) ? id : 'last-used';
  hideEmpty = props.hideEmpty !== false;
}

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  void load();
});
