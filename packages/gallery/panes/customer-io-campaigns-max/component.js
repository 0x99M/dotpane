// Every hour: Customer.io campaigns, 30 days of email metrics for the picked running campaign, your
// segments with member counts (up to 8) and your API-triggered broadcasts. "Send now" triggers a
// broadcast (POST /campaigns/{id}/triggers) after a second click.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HEADERS = { authorization: 'Bearer {{secrets.CUSTOMERIO_KEY}}', accept: 'application/json' };
const SVG = 'http://www.w3.org/2000/svg';
const VIEWS = ['Campaigns', 'Segments', 'Broadcasts'];
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '–');

class Answer extends Error {}

let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Campaigns';
let campaigns = [];
let picked = null;
let metrics = null;
let segments = [];
let broadcasts = [];
let loaded = false;

const base = () =>
  String(dash.props.region) === 'EU'
    ? 'https://api-eu.customer.io/v1/'
    : 'https://api.customer.io/v1/';

const explain = (status) =>
  `Customer.io answered ${String(status)}${status === 401 || status === 403 ? ' — check the App API key and the region' : status === 429 ? ' — too many calls; broadcasts can be sent once every 10 seconds' : ''}.`;

async function get(path, cache) {
  const res = await dash.fetch(`${base()}${path}`, { headers: HEADERS, cache });
  if (!res.ok) throw new Answer(explain(res.status));
  return /** @type {Promise<any>} */ (res.json());
}

const metricsFor = (id) =>
  get(`campaigns/${encodeURIComponent(String(id))}/metrics?period=days&steps=30&type=email`, 600);

async function load() {
  try {
    const [cs, ss, bs] = await Promise.all([
      get('campaigns', 300),
      get('segments', 1800),
      get('broadcasts', 300),
    ]);
    campaigns = (Array.isArray(cs?.campaigns) ? cs.campaigns : [])
      .filter((c) => c?.state === 'running')
      .sort((a, b) => num(b?.updated) - num(a?.updated))
      .slice(0, 8);
    if (!campaigns.some((c) => c.id === picked)) picked = campaigns[0]?.id ?? null;
    const list = (Array.isArray(ss?.segments) ? ss.segments : []).slice(0, 8);
    const [m, ...counts] = await Promise.all([
      picked === null ? Promise.resolve(null) : metricsFor(picked),
      ...list.map((s) =>
        get(`segments/${encodeURIComponent(String(s.id))}/customer_count`, 1800).catch(() => null),
      ),
    ]);
    metrics = m;
    segments = list.map((s, i) => ({ s, count: counts[i] ? num(counts[i].count) : NaN }));
    broadcasts = Array.isArray(bs?.broadcasts) ? bs.broadcasts : [];
    loaded = true;
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Customer.io (${String(err?.code ?? 'error')}).`;
  }
}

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

const series = (key) => {
  const s = metrics?.metric?.series?.[key];
  return Array.isArray(s) ? s.map(num) : [];
};
const total = (key) => series(key).reduce((a, b) => a + b, 0);

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  $('campaigns').hidden = view !== 'Campaigns';
  $('list').hidden = view === 'Campaigns';
  if (!loaded) return;
  $('when').textContent =
    `${String(campaigns.length)} running · ${String(segments.length)} segments`;
  if (view === 'Campaigns') drawCampaign();
  else $('list').replaceChildren(...(view === 'Segments' ? segmentRows() : broadcastRows()));
}

function drawCampaign() {
  $('picker').replaceChildren(
    ...(campaigns.length === 0
      ? [el('span', 'empty', 'No running campaigns.')]
      : campaigns.map((c) => {
          const b = /** @type {HTMLButtonElement} */ (
            priv(el('button', '', String(c?.name || 'Campaign')))
          );
          b.type = 'button';
          b.setAttribute('aria-pressed', String(c.id === picked));
          b.addEventListener('click', async () => {
            picked = c.id;
            render();
            try {
              metrics = await metricsFor(c.id);
            } catch (err) {
              metrics = null;
              note.textContent =
                err instanceof Answer
                  ? err.message
                  : `Couldn't reach Customer.io (${String(err?.code ?? 'error')}).`;
            }
            render();
          });
          return b;
        })),
  );
  const delivered = total('delivered');
  $('sent').textContent = number(total('sent'));
  $('open').textContent = pct(total('opened'), delivered);
  $('click').textContent = pct(total('clicked'), delivered);
  $('converted').textContent = number(total('converted'));
  const sent = series('sent');
  const opened = series('opened');
  const top = Math.max(...sent, ...opened, 1);
  const w = 600 / Math.max(sent.length, 1);
  const bar = (i, n, cls, inset) => {
    const h = Math.max((n / top) * 96, n > 0 ? 2 : 0.5);
    const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
    rect.setAttribute('x', (i * w + w * inset).toFixed(1));
    rect.setAttribute('width', (w * (1 - 2 * inset)).toFixed(1));
    rect.setAttribute('y', (100 - h).toFixed(1));
    rect.setAttribute('height', h.toFixed(1));
    if (cls) rect.setAttribute('class', cls);
    return rect;
  };
  const daysAgo = (i) =>
    new Date(Date.now() - (sent.length - 1 - i) * 86_400_000).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });
  $('bar-g').replaceChildren(
    ...sent.flatMap((n, i) => {
      const back = bar(i, n, '', 0.1);
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${daysAgo(i)}: ${number(n)} sent, ${number(opened[i] ?? 0)} opened`;
      back.append(tip);
      return [back, bar(i, opened[i] ?? 0, 'hi', 0.3)];
    }),
  );
  $('from').textContent = sent.length ? daysAgo(0) : '';
  const name = String(campaigns.find((c) => c.id === picked)?.name ?? 'campaign');
  $('bars').setAttribute(
    'aria-label',
    `${name}: ${number(total('sent'))} emails sent and ${number(total('opened'))} opened over ${String(sent.length)} days`,
  );
}

function segmentRows() {
  if (segments.length === 0) return [el('li', 'empty', 'No segments yet.')];
  const top = Math.max(...segments.map((x) => (Number.isFinite(x.count) ? x.count : 0)), 1);
  return segments.map(({ s, count }) => {
    const li = el('li');
    const fill = el('span', 'fill');
    fill.style.width = `${String(Number.isFinite(count) ? (count / top) * 100 : 0)}%`;
    li.append(
      priv(el('span', 'main', String(s?.name || 'Segment'))),
      priv(el('span', 'amount', Number.isFinite(count) ? `${number(count)} people` : '–')),
      el(
        'span',
        'meta',
        [
          String(s?.type ?? ''),
          s?.state === 'build' ? 'still building' : '',
          String(s?.description ?? ''),
        ]
          .filter(Boolean)
          .join(' · ') || 'Segment',
      ),
      fill,
    );
    return li;
  });
}

function broadcastRows() {
  if (broadcasts.length === 0) return [el('li', 'empty', 'No API-triggered broadcasts yet.')];
  return broadcasts.map((b) => {
    const li = el('li');
    const right = el('span', 'amount');
    right.append(sendButton(b));
    const t = num(b?.updated) * 1000;
    li.append(
      priv(el('span', 'main', String(b?.name || 'Broadcast'))),
      right,
      el(
        'span',
        'meta',
        [
          String(b?.state ?? ''),
          Array.isArray(b?.actions) ? `${String(b.actions.length)} messages` : '',
          t > 0
            ? `changed ${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
            : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    return li;
  });
}

function sendButton(b) {
  const button = /** @type {HTMLButtonElement} */ (el('button', 'act', 'Send now'));
  button.type = 'button';
  button.dataset.armed = 'false';
  button.disabled = b?.state === 'draft';
  button.addEventListener('click', async () => {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = `Click again to send “${String(b?.name ?? 'broadcast')}”`;
      return;
    }
    button.disabled = true;
    button.textContent = 'Sending…';
    try {
      const res = await dash.fetch(
        `${base()}campaigns/${encodeURIComponent(String(b.id))}/triggers`,
        {
          method: 'POST',
          headers: { ...HEADERS, 'content-type': 'application/json' },
          body: '{}',
        },
      );
      /** @type {any} */
      const body = await res.json().catch(() => ({}));
      button.dataset.armed = 'false';
      button.textContent = res.ok ? 'Sent' : 'Send now';
      button.disabled = res.ok;
      note.textContent = res.ok
        ? `Broadcast triggered${body?.id !== undefined ? ` (trigger ${String(body.id)})` : ''}.`
        : explain(res.status);
    } catch (err) {
      button.dataset.armed = 'false';
      button.disabled = false;
      button.textContent = 'Send now';
      note.textContent = `Couldn't reach Customer.io (${String(err?.code ?? 'error')}).`;
    }
  });
  return button;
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
