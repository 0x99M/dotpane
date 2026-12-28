// Every hour, one GraphQL query to Open Collective: balance, money received and spent over 12
// months with income per month, the 20 newest backers (tier and lifetime giving), the tiers and the
// 10 latest expenses of a collective.
const $ = (id) => document.getElementById(id);
const note = $('note');
const SVG = 'http://www.w3.org/2000/svg';
const VIEWS = ['Income', 'Backers', 'Tiers', 'Expenses'];
const QUERY = `query Funds($slug: String!, $from: DateTime!) {
  account(slug: $slug) {
    name slug imageUrl currency
    ... on AccountWithContributions {
      totalFinancialContributors
      tiers { nodes { id name amount { valueInCents currency } frequency } }
    }
    stats {
      balance { valueInCents currency }
      totalAmountReceived(dateFrom: $from) { valueInCents currency }
      totalAmountSpent(dateFrom: $from) { valueInCents currency }
      totalAmountReceivedTimeSeries(dateFrom: $from, timeUnit: MONTH) {
        nodes { date amount { valueInCents currency } }
      }
    }
    members(role: [BACKER], limit: 20, orderBy: { field: CREATED_AT, direction: DESC }) {
      totalCount
      nodes { since tier { name } totalDonations { valueInCents currency } account { name slug imageUrl } }
    }
  }
  expenses(account: { slug: $slug }, limit: 10) {
    totalCount
    nodes { id description createdAt status amount currency payee { name } }
  }
}`;

class Answer extends Error {}

let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Income';
let data = null;

const slug = () =>
  String(dash.props.collective ?? '')
    .trim()
    .replace(/^https?:\/\/opencollective\.com\//u, '')
    .replace(/[/?#].*$/u, '') || 'babel';

function money(m, compact) {
  const cents = Number(m?.valueInCents);
  if (!Number.isFinite(cents)) return '–';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: String(m?.currency || 'USD'),
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact || cents % 100 === 0 ? 0 : 2,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${String(m?.currency ?? '')}`;
  }
}

/** The first day of the month 11 months ago, so the year has 12 bars. */
function yearStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11, 1)).toISOString();
}

async function load() {
  try {
    const res = await dash.fetch('https://api.opencollective.com/graphql/v2', {
      method: 'POST',
      headers: {
        'personal-token': '{{secrets.OPENCOLLECTIVE_TOKEN}}',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ query: QUERY, variables: { slug: slug(), from: yearStart() } }),
    });
    /** @type {any} */
    const body = await res.json().catch(() => null);
    if (!res.ok)
      throw new Answer(
        `Open Collective answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the personal token' : res.status === 429 ? ' — too many calls, it will try again' : ''}.`,
      );
    const a = body?.data?.account;
    if (!a)
      throw new Answer(
        Array.isArray(body?.errors) && body.errors.length
          ? `Open Collective: ${String(body.errors[0]?.message ?? 'error')}`
          : `No collective called “${slug()}”.`,
      );
    data = {
      a,
      expenses: Array.isArray(body?.data?.expenses?.nodes) ? body.data.expenses.nodes : [],
    };
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Open Collective (${String(err?.code ?? 'error')}).`;
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function avatar(url, cls) {
  const img = document.createElement('img');
  img.className = cls;
  img.alt = '';
  if (/^https:\/\//u.test(String(url ?? ''))) img.src = String(url);
  return img;
}

const short = (text) => {
  const t = Date.parse(String(text ?? ''));
  return Number.isFinite(t)
    ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' })
    : '';
};

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  $('income').hidden = view !== 'Income';
  $('list').hidden = view === 'Income';
  if (!data) return;
  const { a } = data;
  $('head').firstElementChild?.replaceWith(
    a.imageUrl ? avatar(a.imageUrl, '') : el('span', 'initial', String(a.name ?? '?').slice(0, 1)),
  );
  $('name').textContent = String(a.name || a.slug || 'Collective');
  $('sub').textContent = `opencollective.com/${String(a.slug ?? slug())}`;
  $('balance').textContent = money(a.stats?.balance, true);
  $('received').textContent = money(a.stats?.totalAmountReceived, true);
  const spent = a.stats?.totalAmountSpent;
  $('spent').textContent = money(
    spent ? { ...spent, valueInCents: Math.abs(Number(spent.valueInCents)) } : null,
    true,
  );
  const backers = Number(a.totalFinancialContributors);
  $('backers').textContent = Number.isFinite(backers)
    ? new Intl.NumberFormat().format(backers)
    : '–';
  if (view === 'Income') drawIncome();
  else
    $('list').replaceChildren(
      ...(view === 'Backers' ? backerRows() : view === 'Tiers' ? tierRows() : expenseRows()),
    );
}

function drawIncome() {
  const nodes = Array.isArray(data.a.stats?.totalAmountReceivedTimeSeries?.nodes)
    ? data.a.stats.totalAmountReceivedTimeSeries.nodes
    : [];
  const byMonth = new Map(nodes.map((n) => [String(n?.date ?? '').slice(0, 7), n?.amount]));
  const start = new Date(yearStart());
  const series = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    const amount = byMonth.get(d.toISOString().slice(0, 7));
    series.push({
      d,
      cents: Number(amount?.valueInCents) || 0,
      currency: String(amount?.currency || data.a.currency || 'USD'),
    });
  }
  const top = Math.max(...series.map((x) => x.cents), 1);
  const w = 600 / series.length;
  const label = (d) => d.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' });
  $('bar-g').replaceChildren(
    ...series.map((x, i) => {
      const h = Math.max((x.cents / top) * 96, x.cents > 0 ? 2 : 0.5);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (100 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      if (i === series.length - 1) rect.setAttribute('class', 'hi');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${label(x.d)}: ${money({ valueInCents: x.cents, currency: x.currency }, false)}`;
      rect.append(tip);
      return rect;
    }),
  );
  $('labels').replaceChildren(...series.map((x) => el('span', '', label(x.d))));
  const best = series.reduce((p, q) => (q.cents > p.cents ? q : p));
  $('bars').setAttribute(
    'aria-label',
    `Money received per month for 12 months, best ${label(best.d)} with ${money({ valueInCents: best.cents, currency: best.currency }, false)}`,
  );
}

function backerRows() {
  const nodes = Array.isArray(data.a.members?.nodes) ? data.a.members.nodes : [];
  if (nodes.length === 0) return [el('li', 'empty', 'No backers yet.')];
  return nodes.map((m) => {
    const li = el('li');
    li.append(
      avatar(m?.account?.imageUrl, 'avatar'),
      el('span', 'main', String(m?.account?.name || 'Backer')),
      el('span', 'amount', money(m?.totalDonations, false)),
      el(
        'span',
        'meta',
        [m?.tier?.name ? String(m.tier.name) : 'No tier', `since ${short(m?.since)}`].join(' · '),
      ),
    );
    return li;
  });
}

function tierRows() {
  const nodes = Array.isArray(data.a.tiers?.nodes) ? data.a.tiers.nodes : [];
  if (nodes.length === 0) return [el('li', 'empty', 'This collective has no tiers.')];
  const per = { MONTHLY: 'a month', YEARLY: 'a year', ONETIME: 'once', FLEXIBLE: 'any time' };
  return nodes.map((t) => {
    const li = el('li', 'plain');
    li.append(
      el('span', 'main', String(t?.name || 'Tier')),
      el('span', 'amount', money(t?.amount, false)),
      el('span', 'meta', per[String(t?.frequency)] ?? String(t?.frequency ?? '').toLowerCase()),
    );
    return li;
  });
}

function expenseRows() {
  if (data.expenses.length === 0) return [el('li', 'empty', 'No expenses yet.')];
  return data.expenses.map((x) => {
    const li = el('li', 'plain');
    const status = String(x?.status ?? '');
    const right = el('span', 'amount');
    right.append(
      money({ valueInCents: x?.amount, currency: x?.currency }, false),
      ' ',
      el(
        'span',
        status === 'PAID' ? 'chip good' : status === 'REJECTED' ? 'chip bad' : 'chip',
        status.toLowerCase() || 'unknown',
      ),
    );
    li.append(
      el('span', 'main', String(x?.description || 'Expense')),
      right,
      el(
        'span',
        'meta',
        [String(x?.payee?.name ?? ''), short(x?.createdAt)].filter(Boolean).join(' · '),
      ),
    );
    return li;
  });
}

for (const name of VIEWS)
  $(`tab-${name}`).addEventListener('click', () => {
    view = name;
    render();
  });

dash.onProps(() => {
  if (VIEWS.includes(String(dash.props.view))) view = String(dash.props.view);
  void load();
});
render();
dash.refresh(3600, load);
