// This month's spending by category from Lunch Money's v2 API with the user's token: the
// summary every 15 minutes, category names and the primary currency once a day (dash.storage).
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.lunchmoney.dev/v2';
const HEADERS = { authorization: 'Bearer {{secrets.LUNCH_MONEY_TOKEN}}' };
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long' });
let top = 12;
/** @type {{ at: string, currency: string, cats: Record<string, { name: string, income: boolean, excluded: boolean, group: boolean }> } | null} */
let meta = null;

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function money(v) {
  if (!Number.isFinite(v)) return '–';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: (meta?.currency || 'usd').toUpperCase(),
    }).format(v);
  } catch {
    return v.toFixed(2);
  }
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

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Lunch Money token in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Lunch Money took too long — trying again soon';
  return `Lunch Money call failed (${code})`;
}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok) {
    const text =
      res.status === 401
        ? 'Lunch Money answered 401 — check the token'
        : res.status === 429
          ? 'Lunch Money is busy — trying again later'
          : `Lunch Money answered ${res.status}`;
    throw Object.assign(new Error(text), { status: res.status });
  }
  return res.json();
}

async function loadMeta() {
  const day = ymd(new Date());
  if (meta?.at === day) return;
  const [me, list] = await Promise.all([get('/me'), get('/categories?format=flattened')]);
  /** @type {Record<string, any>} */
  const cats = {};
  for (const c of Array.isArray(list?.categories) ? list.categories : [])
    cats[String(c.id)] = {
      name: String(c.name ?? 'Unnamed'),
      income: c.is_income === true,
      excluded: c.exclude_from_totals === true,
      group: c.is_group === true,
    };
  meta = { at: day, currency: String(me?.primary_currency ?? 'usd'), cats };
  await dash.storage.set('meta', meta);
}

async function load() {
  try {
    await loadMeta();
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const body = await get(
      `/summary?start_date=${ymd(first)}&end_date=${ymd(last)}&include_totals=true`,
    );
    $('month').textContent = MONTH.format(now);
    const rows = [];
    for (const c of Array.isArray(body?.categories) ? body.categories : []) {
      const info = meta?.cats[String(c.category_id)];
      if (!info || info.income || info.excluded || info.group) continue;
      const spent = (c.totals?.other_activity ?? 0) + (c.totals?.recurring_activity ?? 0);
      if (spent > 0) rows.push({ name: info.name, spent, uncat: false });
    }
    const uncategorized = body?.totals?.outflow?.uncategorized ?? 0;
    if (uncategorized > 0) rows.push({ name: 'Uncategorized', spent: uncategorized, uncat: true });
    rows.sort((a, b) => b.spent - a.spent);
    const total = rows.reduce((s, r) => s + r.spent, 0);
    $('total').textContent = money(total);
    const inflow = body?.totals?.inflow;
    const income = inflow
      ? Math.abs((inflow.other_activity ?? 0) + (inflow.recurring_activity ?? 0))
      : 0;
    $('income').textContent = income > 0 ? `${money(income)} in` : '';
    $('list').replaceChildren(
      ...rows.slice(0, top).map((r) => {
        const li = el('li', r.uncat ? 'uncat' : '');
        const share = total > 0 ? r.spent / total : 0;
        const track = el('div', 'track');
        const fill = el('div', 'fill');
        fill.style.width = `${Math.max(share * 100, 1).toFixed(1)}%`;
        track.append(fill);
        li.append(
          el('span', 'name', r.name),
          el('span', 'pct', `${Math.round(share * 100)}%`),
          el('span', 'amt', money(r.spent)),
          track,
        );
        return li;
      }),
    );
    const more = rows.length - top;
    const time = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(
      rows.length === 0
        ? 'No spending yet this month'
        : `${more > 0 ? `${more} more · ` : ''}Updated ${time}`,
    );
  } catch (err) {
    say(err.code ? dashText(err.code) : err.message || 'Could not read Lunch Money', true);
  }
}

function setProps(props) {
  const n = Number(props.top);
  top = Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 3), 40) : 12;
}

setProps(dash.props);
void dash.storage
  .get('meta')
  .catch(() => undefined)
  .then((m) => {
    meta = /** @type {any} */ (m) ?? null;
    dash.refresh(900, load);
  });
dash.onProps((props) => {
  setProps(props);
  void load();
});
