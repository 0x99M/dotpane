// Every 30 minutes lists your Customer.io campaigns, then asks for 7 days of email metrics for the
// five most recently changed running ones and shows sends, open and click rates per campaign.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HEADERS = { authorization: 'Bearer {{secrets.CUSTOMERIO_KEY}}', accept: 'application/json' };
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '–');

class Answer extends Error {}

const base = () =>
  String(dash.props.region) === 'EU'
    ? 'https://api-eu.customer.io/v1/'
    : 'https://api.customer.io/v1/';

async function get(path) {
  const res = await dash.fetch(`${base()}${path}`, { headers: HEADERS, cache: 300 });
  if (!res.ok)
    throw new Answer(
      `Customer.io answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the App API key and the region' : res.status === 429 ? ' — too many calls, it will try again' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

/** Sums one series of a metrics answer: { metric: { series: { sent: [..] } } }. */
const sum = (m, key) => {
  const s = m?.metric?.series?.[key];
  return Array.isArray(s) ? s.reduce((a, b) => a + num(b), 0) : 0;
};

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function load() {
  try {
    const body = await get('campaigns');
    const all = Array.isArray(body?.campaigns) ? body.campaigns : [];
    const running = all
      .filter((c) => c?.state === 'running' || c?.active === true)
      .sort((a, b) => num(b?.updated) - num(a?.updated))
      .slice(0, 5);
    const metrics = await Promise.all(
      running.map((c) =>
        get(`campaigns/${encodeURIComponent(String(c.id))}/metrics?period=days&steps=7&type=email`),
      ),
    );
    const rows = running.map((c, i) => ({
      c,
      sent: sum(metrics[i], 'sent'),
      delivered: sum(metrics[i], 'delivered'),
      opened: sum(metrics[i], 'opened'),
      clicked: sum(metrics[i], 'clicked'),
    }));
    const total = (key) => rows.reduce((s, r) => s + r[key], 0);
    $('sent').textContent = number(total('sent'));
    $('open').textContent = pct(total('opened'), total('delivered'));
    $('click').textContent = pct(total('clicked'), total('delivered'));
    $('count').textContent = `${String(all.filter((c) => c?.state === 'running').length)} running`;
    $('list').replaceChildren(
      ...(rows.length === 0
        ? [el('li', 'empty', 'No running campaigns.')]
        : rows.map((r) => {
            const li = el('li');
            li.append(
              priv(el('span', 'main', String(r.c?.name || 'Campaign'))),
              priv(el('span', 'amount', `${number(r.sent)} sent`)),
              priv(
                el(
                  'span',
                  'meta',
                  `${pct(r.opened, r.delivered)} open · ${pct(r.clicked, r.delivered)} click`,
                ),
              ),
            );
            return li;
          })),
    );
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Customer.io (${String(err?.code ?? 'error')}).`;
  }
}

dash.onProps(() => void load());
dash.refresh(1800, load);
