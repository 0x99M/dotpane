// Every 30 minutes, one GraphQL query to Open Collective: a collective's balance, its number of
// financial contributors and its 10 latest incoming contributions, with who gave and how much.
const $ = (id) => document.getElementById(id);
const note = $('note');
const QUERY = `query Backers($slug: String!) {
  account(slug: $slug) {
    name slug imageUrl currency
    ... on AccountWithContributions { totalFinancialContributors }
    stats { balance { valueInCents currency } }
    transactions(limit: 10, type: CREDIT, kind: [CONTRIBUTION]) {
      totalCount
      nodes { id createdAt amount { valueInCents currency } fromAccount { name slug imageUrl } }
    }
  }
}`;

class Answer extends Error {}

const slug = () =>
  String(dash.props.collective ?? '')
    .trim()
    .replace(/^https?:\/\/opencollective\.com\//u, '')
    .replace(/[/?#].*$/u, '') || 'babel';

function money(m) {
  const cents = Number(m?.valueInCents);
  if (!Number.isFinite(cents)) return '–';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: String(m?.currency || 'USD'),
      maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${String(m?.currency ?? '')}`;
  }
}

function ago(text) {
  const t = Date.parse(String(text ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 3600) return `${String(Math.max(1, Math.floor(s / 60)))} min ago`;
  if (s < 86_400) return `${String(Math.floor(s / 3600))} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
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

async function load() {
  try {
    const res = await dash.fetch('https://api.opencollective.com/graphql/v2', {
      method: 'POST',
      headers: {
        'personal-token': '{{secrets.OPENCOLLECTIVE_TOKEN}}',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ query: QUERY, variables: { slug: slug() } }),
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
    $('head').firstElementChild?.replaceWith(
      a.imageUrl
        ? avatar(a.imageUrl, '')
        : el('span', 'initial', String(a.name ?? '?').slice(0, 1)),
    );
    $('name').textContent = String(a.name || a.slug || 'Collective');
    $('sub').textContent = `opencollective.com/${String(a.slug ?? slug())}`;
    $('balance').textContent = money(a.stats?.balance);
    const backers = Number(a.totalFinancialContributors);
    $('backers').textContent = Number.isFinite(backers)
      ? new Intl.NumberFormat().format(backers)
      : '–';
    const gifts = Array.isArray(a.transactions?.nodes) ? a.transactions.nodes : [];
    $('list').replaceChildren(
      ...(gifts.length
        ? gifts.map((g) => {
            const li = el('li');
            li.append(
              avatar(g.fromAccount?.imageUrl, 'avatar'),
              el('span', 'main', String(g.fromAccount?.name || 'Someone')),
              el('span', 'amount', money(g.amount)),
              el('span', 'meta', ago(g.createdAt) || 'Contribution'),
            );
            return li;
          })
        : [el('li', 'empty', 'No contributions yet.')]),
    );
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Open Collective (${String(err?.code ?? 'error')}).`;
  }
}

dash.onProps(() => void load());
dash.refresh(1800, load);
