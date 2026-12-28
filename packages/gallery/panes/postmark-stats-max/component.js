// Every 30 minutes: Postmark's message streams, a 30-day outbound overview per sending stream (up
// to 4), daily sends and bounces, and the 25 latest bounces. A bounce that Postmark allows can be
// reactivated with a second click (PUT /bounces/{id}/activate).
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.postmarkapp.com/';
const HEADERS = {
  'x-postmark-server-token': '{{secrets.POSTMARK_TOKEN}}',
  accept: 'application/json',
};
const SVG = 'http://www.w3.org/2000/svg';
const VIEWS = ['Streams', 'Daily', 'Bounces'];
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

class Answer extends Error {}

let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Streams';
let data = null;

const explain = (status) =>
  `Postmark answered ${String(status)}${status === 401 || status === 422 ? ' — check the server API token' : status === 429 ? ' — too many calls, it will try again' : ''}.`;

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache: 300 });
  if (!res.ok) throw new Answer(explain(res.status));
  return /** @type {Promise<any>} */ (res.json());
}

function day(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function load() {
  try {
    const range = `fromdate=${day(Date.now() - 29 * 86_400_000)}&todate=${day(Date.now())}`;
    const [streams, overview, sends, bounceDays, bounces] = await Promise.all([
      get('message-streams'),
      get(`stats/outbound?${range}`),
      get(`stats/outbound/sends?${range}`),
      get(`stats/outbound/bounces?${range}`),
      get('bounces?count=25&offset=0'),
    ]);
    const sending = (Array.isArray(streams?.MessageStreams) ? streams.MessageStreams : [])
      .filter((s) => s?.MessageStreamType !== 'Inbound' && !s?.ArchivedAt)
      .slice(0, 4);
    const perStream = await Promise.all(
      sending.map((s) =>
        get(`stats/outbound?${range}&messagestream=${encodeURIComponent(String(s.ID))}`),
      ),
    );
    data = {
      overview: overview ?? {},
      streams: sending.map((s, i) => ({ stream: s, stats: perStream[i] ?? {} })),
      sends: Array.isArray(sends?.Days) ? sends.Days : [],
      bounceDays: Array.isArray(bounceDays?.Days) ? bounceDays.Days : [],
      bounceTotals: bounceDays ?? {},
      bounces: Array.isArray(bounces?.Bounces) ? bounces.Bounces : [],
      bounceCount: num(bounces?.TotalCount),
    };
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Postmark (${String(err?.code ?? 'error')}).`;
  }
}

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  if (!data) return;
  const o = data.overview;
  $('sent').textContent = number(num(o.Sent));
  $('bounce').textContent = `${num(o.BounceRate).toFixed(2)}%`;
  $('spam').textContent = `${num(o.SpamComplaintsRate).toFixed(2)}%`;
  $('hardsoft').textContent =
    `${number(num(data.bounceTotals.HardBounce))} · ${number(num(data.bounceTotals.SoftBounce))}`;
  $('when').textContent = `${String(data.streams.length)} streams`;
  $('daily').hidden = view !== 'Daily';
  $('list').hidden = view === 'Daily';
  if (view === 'Daily') drawDaily();
  else $('list').replaceChildren(...(view === 'Streams' ? streamRows() : bounceRows()));
}

const short = (date) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function drawDaily() {
  const sent = new Map(data.sends.map((d) => [String(d?.Date ?? '').slice(0, 10), num(d?.Sent)]));
  const bounced = new Map(
    data.bounceDays.map((d) => [
      String(d?.Date ?? '').slice(0, 10),
      num(d?.HardBounce) + num(d?.SoftBounce) + num(d?.Transient),
    ]),
  );
  const series = [];
  for (let i = 29; i >= 0; i--) {
    const d = day(Date.now() - i * 86_400_000);
    series.push({ date: d, sent: sent.get(d) ?? 0, bounced: bounced.get(d) ?? 0 });
  }
  const top = Math.max(...series.map((x) => x.sent), 1);
  const w = 600 / series.length;
  const bar = (x, y, width, h, cls) => {
    const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
    rect.setAttribute('x', x.toFixed(1));
    rect.setAttribute('width', width.toFixed(1));
    rect.setAttribute('y', y.toFixed(1));
    rect.setAttribute('height', h.toFixed(1));
    if (cls) rect.setAttribute('class', cls);
    return rect;
  };
  $('bar-g').replaceChildren(
    ...series.flatMap((x, i) => {
      const h = Math.max((x.sent / top) * 96, x.sent > 0 ? 2 : 0.5);
      const main = bar(i * w + w * 0.12, 100 - h, w * 0.76, h, '');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${short(x.date)}: ${number(x.sent)} sent, ${number(x.bounced)} bounced`;
      main.append(tip);
      if (x.bounced === 0) return [main];
      const bh = Math.max((x.bounced / top) * 96, 3);
      return [main, bar(i * w + w * 0.12, 100 - bh, w * 0.76, bh, 'hi')];
    }),
  );
  const best = series.reduce((a, b) => (b.sent > a.sent ? b : a));
  $('from').textContent = short(series[0].date);
  $('peak').textContent = `Peak ${number(best.sent)} on ${short(best.date)} · lime: bounces`;
  $('bars').setAttribute(
    'aria-label',
    `Emails sent per day for 30 days with bounces in lime, peak ${number(best.sent)} on ${short(best.date)}`,
  );
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function empty(text) {
  return [el('li', 'empty', text)];
}

function streamRows() {
  if (data.streams.length === 0) return empty('No sending streams on this server.');
  const top = Math.max(...data.streams.map((s) => num(s.stats.Sent)), 1);
  return data.streams.map(({ stream, stats }) => {
    const li = el('li');
    const fill = el('span', 'fill');
    fill.style.width = `${String(Math.min((num(stats.Sent) / top) * 100, 100))}%`;
    const tracked = num(stats.Tracked);
    li.append(
      el('span', 'main', String(stream.Name || stream.ID || 'Stream')),
      el('span', 'amount', `${number(num(stats.Sent))} sent`),
      el(
        'span',
        'meta',
        [
          String(stream.MessageStreamType ?? ''),
          `${num(stats.BounceRate).toFixed(2)}% bounced`,
          `${num(stats.SpamComplaintsRate).toFixed(2)}% spam`,
          tracked > 0 ? `${((num(stats.UniqueOpens) / tracked) * 100).toFixed(1)}% opened` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
      fill,
    );
    return li;
  });
}

function bounceRows() {
  if (data.bounces.length === 0) return empty('No bounces on the default stream.');
  return data.bounces.map((b) => {
    const li = el('li');
    const t = Date.parse(String(b?.BouncedAt ?? ''));
    const right = el('span', 'amount');
    if (b?.Inactive && b?.CanActivate) right.append(activateButton(b));
    else
      right.textContent = Number.isFinite(t)
        ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
        : '';
    li.append(
      el('span', 'main', String(b?.Email || 'Unknown address')),
      right,
      el(
        'span',
        'meta',
        [
          String(b?.Name || b?.Type || 'Bounce'),
          String(b?.Subject ?? ''),
          String(b?.Description ?? ''),
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    return li;
  });
}

function activateButton(b) {
  const button = /** @type {HTMLButtonElement} */ (el('button', 'act', 'Reactivate'));
  button.type = 'button';
  button.dataset.armed = 'false';
  button.addEventListener('click', async () => {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = 'Click again to reactivate';
      return;
    }
    button.disabled = true;
    button.textContent = 'Reactivating…';
    try {
      const res = await dash.fetch(`${API}bounces/${encodeURIComponent(String(b.ID))}/activate`, {
        method: 'PUT',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: '',
      });
      button.dataset.armed = 'false';
      button.textContent = res.ok ? 'Reactivated' : `Failed (${String(res.status)})`;
      if (!res.ok) button.disabled = false;
      note.textContent = res.ok
        ? `${String(b.Email ?? 'Address')} can receive email again.`
        : explain(res.status);
    } catch (err) {
      button.dataset.armed = 'false';
      button.disabled = false;
      button.textContent = 'Reactivate';
      note.textContent = `Couldn't reach Postmark (${String(err?.code ?? 'error')}).`;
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
  render();
});
render();
dash.refresh(1800, load);
