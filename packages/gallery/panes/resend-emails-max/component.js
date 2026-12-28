// Every 5 minutes asks Resend for the last 100 emails; every 30 minutes (and on the first run) for
// the sending domains too. Emails filter by last event and search locally; a domain that isn't
// verified can be re-checked with a second click (POST /domains/{id}/verify).
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.resend.com/';
const HEADERS = { authorization: 'Bearer {{secrets.RESEND_KEY}}', accept: 'application/json' };
const SVG = 'http://www.w3.org/2000/svg';
const VIEWS = ['Emails', 'Chart', 'Domains'];
const FILTERS = ['All', 'Delivered', 'Opened', 'Clicked', 'Bounced', 'Other'];
const GOOD = new Set(['delivered', 'opened', 'clicked']);
const BAD = new Set(['bounced', 'complained', 'failed', 'canceled']);
const LABELS = {
  sent: 'Sent',
  queued: 'Queued',
  scheduled: 'Scheduled',
  delivered: 'Delivered',
  delivery_delayed: 'Delayed',
  opened: 'Opened',
  clicked: 'Clicked',
  bounced: 'Bounced',
  complained: 'Complained',
  failed: 'Failed',
  canceled: 'Canceled',
};
const number = (n) => new Intl.NumberFormat().format(n);

class Answer extends Error {}

let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Emails';
let filter = 'All';
let query = '';
let emails = [];
let domains = [];
let loaded = false;
let runs = 0;

const explain = (status) =>
  `Resend answered ${String(status)}${status === 401 || status === 403 ? ' — use a full-access API key' : status === 429 ? ' — too many calls, it will try again' : ''}.`;

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) throw new Answer(explain(res.status));
  return /** @type {Promise<any>} */ (res.json());
}

/** Resend times look like "2026-04-03 22:13:42.674981+00". */
function parseTime(text) {
  const t = Date.parse(
    String(text ?? '')
      .replace(' ', 'T')
      .replace(/([+-]\d{2})$/u, '$1:00'),
  );
  return Number.isFinite(t) ? t : NaN;
}

function ago(t) {
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${String(Math.floor(s / 60))} min ago`;
  if (s < 86_400) return `${String(Math.floor(s / 3600))} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

async function load() {
  try {
    const wantDomains = runs % 6 === 0;
    runs += 1;
    const [list, doms] = await Promise.all([
      get('emails?limit=100', 60),
      wantDomains ? get('domains', 300) : Promise.resolve(null),
    ]);
    emails = Array.isArray(list?.data) ? list.data : [];
    if (doms) domains = Array.isArray(doms?.data) ? doms.data : [];
    loaded = true;
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Resend (${String(err?.code ?? 'error')}).`;
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chip(event) {
  const key = String(event ?? '');
  const c = el('span', 'chip', LABELS[key] ?? (key ? key.replace(/_/gu, ' ') : 'Unknown'));
  if (GOOD.has(key) || key === 'verified') c.classList.add('good');
  if (BAD.has(key) || key === 'failed') c.classList.add('bad');
  return c;
}

const eventOf = (e) => String(e?.last_event ?? '');
const pct = (n, of) => (of > 0 ? `${((n / of) * 100).toFixed(0)}%` : '–');

function matches(e) {
  const ev = eventOf(e);
  if (filter === 'Other' && (GOOD.has(ev) || ev === 'bounced')) return false;
  if (filter !== 'All' && filter !== 'Other' && ev !== filter.toLowerCase()) return false;
  if (!query) return true;
  const to = Array.isArray(e?.to) ? e.to.join(' ') : String(e?.to ?? '');
  return `${String(e?.subject ?? '')} ${to}`.toLowerCase().includes(query);
}

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  $('chips').replaceChildren(
    ...FILTERS.map((name) => {
      const b = /** @type {HTMLButtonElement} */ (el('button', '', name));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(filter === name));
      b.addEventListener('click', () => {
        filter = name;
        render();
      });
      return b;
    }),
  );
  $('filters').hidden = view !== 'Emails';
  $('chart').hidden = view !== 'Chart';
  $('list').hidden = view === 'Chart';
  if (!loaded) return;
  const n = emails.length;
  const count = (set) => emails.filter((e) => set.has(eventOf(e))).length;
  $('ok').textContent = pct(count(GOOD), n);
  $('opened').textContent = pct(count(new Set(['opened', 'clicked'])), n);
  $('clicked').textContent = pct(count(new Set(['clicked'])), n);
  $('bad').textContent = number(count(new Set(['bounced', 'failed', 'complained'])));
  $('when').textContent = `Last ${String(n)} emails`;
  if (view === 'Chart') drawChart();
  else $('list').replaceChildren(...(view === 'Emails' ? emailRows() : domainRows()));
}

function emailRows() {
  const shown = emails.filter(matches);
  if (shown.length === 0)
    return [el('li', 'empty', emails.length === 0 ? 'No emails sent yet.' : 'Nothing matches.')];
  return shown.map((e) => {
    const li = el('li');
    const to = Array.isArray(e?.to) ? e.to.join(', ') : String(e?.to ?? '');
    const right = el('span', 'amount');
    right.append(chip(e?.last_event));
    li.append(
      el('span', 'main', String(e?.subject || '(no subject)')),
      right,
      el(
        'span',
        'meta',
        [to, String(e?.from ?? ''), ago(parseTime(e?.created_at))].filter(Boolean).join(' · '),
      ),
    );
    return li;
  });
}

function dayKey(t) {
  const d = new Date(t);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1)}-${String(d.getDate())}`;
}

function drawChart() {
  const per = new Map();
  for (const e of emails) {
    const t = parseTime(e?.created_at);
    if (Number.isFinite(t)) per.set(dayKey(t), (per.get(dayKey(t)) ?? 0) + 1);
  }
  const series = [];
  for (let i = 13; i >= 0; i--) {
    const t = Date.now() - i * 86_400_000;
    series.push({ t, n: per.get(dayKey(t)) ?? 0 });
  }
  const top = Math.max(...series.map((x) => x.n), 1);
  const w = 600 / series.length;
  const name = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  $('bar-g').replaceChildren(
    ...series.map((x, i) => {
      const h = Math.max((x.n / top) * 96, x.n > 0 ? 2 : 0.5);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (100 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      if (i === series.length - 1) rect.setAttribute('class', 'hi');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${name(x.t)}: ${number(x.n)} emails`;
      rect.append(tip);
      return rect;
    }),
  );
  const best = series.reduce((a, b) => (b.n > a.n ? b : a));
  $('from').textContent = name(series[0].t);
  $('peak').textContent =
    `Peak ${number(best.n)} on ${name(best.t)} (of the last ${String(emails.length)})`;
  $('bars').setAttribute(
    'aria-label',
    `Emails sent per day over 14 days, from the last ${String(emails.length)} emails; peak ${number(best.n)} on ${name(best.t)}`,
  );
}

function domainRows() {
  if (domains.length === 0) return [el('li', 'empty', 'No domains added yet.')];
  return domains.map((d) => {
    const li = el('li');
    const status = String(d?.status ?? '');
    const right = el('span', 'amount');
    right.append(chip(status));
    if (status !== 'verified') right.append(' ', verifyButton(d));
    const caps = d?.capabilities && typeof d.capabilities === 'object' ? d.capabilities : {};
    li.append(
      el('span', 'main', String(d?.name || 'Domain')),
      right,
      el(
        'span',
        'meta',
        [
          String(d?.region ?? ''),
          caps.sending ? `sending ${String(caps.sending)}` : '',
          caps.receiving ? `receiving ${String(caps.receiving)}` : '',
          `added ${ago(parseTime(d?.created_at))}`,
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    return li;
  });
}

function verifyButton(d) {
  const button = /** @type {HTMLButtonElement} */ (el('button', 'act', 'Verify'));
  button.type = 'button';
  button.dataset.armed = 'false';
  button.addEventListener('click', async () => {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = 'Click again to re-check DNS';
      return;
    }
    button.disabled = true;
    button.textContent = 'Asking…';
    try {
      const res = await dash.fetch(`${API}domains/${encodeURIComponent(String(d.id))}/verify`, {
        method: 'POST',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: '{}',
      });
      button.dataset.armed = 'false';
      button.textContent = res.ok ? 'Check started' : `Failed (${String(res.status)})`;
      button.disabled = res.ok;
      note.textContent = res.ok
        ? `Resend is checking ${String(d.name ?? 'the domain')}; its status updates within 30 minutes.`
        : explain(res.status);
      if (res.ok) runs = 0;
    } catch (err) {
      button.dataset.armed = 'false';
      button.disabled = false;
      button.textContent = 'Verify';
      note.textContent = `Couldn't reach Resend (${String(err?.code ?? 'error')}).`;
    }
  });
  return button;
}

for (const name of VIEWS)
  $(`tab-${name}`).addEventListener('click', () => {
    view = name;
    render();
  });
$('search').addEventListener('input', (e) => {
  query = String(/** @type {HTMLInputElement} */ (e.target).value)
    .trim()
    .toLowerCase();
  render();
});

dash.onProps(() => {
  if (VIEWS.includes(String(dash.props.view))) view = String(dash.props.view);
  render();
});
render();
dash.refresh(300, load);
