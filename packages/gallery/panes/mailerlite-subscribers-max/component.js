// Every 30 minutes, four MailerLite calls: the active count, this month's sign-ups, groups and
// sent campaigns. Sign-ups of finished months are counted once and kept in dash.storage, so the
// 12-month chart costs one call per month only the first time.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://connect.mailerlite.com/api/';
const HEADERS = {
  authorization: 'Bearer {{secrets.MAILERLITE_KEY}}',
  accept: 'application/json',
};
const SVG = 'http://www.w3.org/2000/svg';
const VIEWS = ['Growth', 'Groups', 'Campaigns'];
const number = (n) => new Intl.NumberFormat().format(n);

class Answer extends Error {}

/** @type {Record<string, number>} sign-ups per finished month, YYYY-MM */
let months = {};
let data = null;
let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Growth';

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `MailerLite answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token' : res.status === 429 ? ' — too many calls, it will try again' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

const pad = (n) => String(n).padStart(2, '0');
const monthKey = (y, m) => `${String(y)}-${pad(m + 1)}`;

/** The last 12 months, oldest first, as { key, from, to, y, m }. */
function lastMonths() {
  const now = new Date();
  const out = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const y = d.getFullYear();
    const m = d.getMonth();
    const end = new Date(y, m + 1, 0).getDate();
    out.push({
      key: monthKey(y, m),
      from: `${monthKey(y, m)}-01`,
      to: `${monthKey(y, m)}-${pad(end)}`,
      y,
      m,
    });
  }
  return out;
}

async function joined(from, to) {
  const body = await get(
    `subscribers?limit=0&filter%5Bsubscribed_from%5D=${from}&filter%5Bsubscribed_to%5D=${to}`,
  );
  const n = Number(body?.total);
  return Number.isFinite(n) ? n : 0;
}

/** MailerLite rates are { float: 0.5, string: "50%" }. */
function rate(r) {
  const n = Number(r?.float ?? r);
  if (!Number.isFinite(n)) return NaN;
  return n > 1 ? n : n * 100;
}

const pct = (n) => (Number.isFinite(n) ? `${n.toFixed(1)}%` : '–');

function when(text) {
  const t = Date.parse(String(text ?? '').replace(' ', 'T'));
  return Number.isFinite(t)
    ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    : '';
}

async function load() {
  try {
    const list = lastMonths();
    const current = list[list.length - 1];
    const missing = list.slice(0, -1).filter((x) => !Number.isFinite(months[x.key]));
    const [active, thisMonth, groups, campaigns, ...past] = await Promise.all([
      get('subscribers?limit=0&filter%5Bstatus%5D=active'),
      joined(current.from, current.to),
      get('groups?limit=25&sort=-active_count'),
      get('campaigns?filter%5Bstatus%5D=sent&limit=10'),
      ...missing.map((x) => joined(x.from, x.to)),
    ]);
    missing.forEach((x, i) => {
      months[x.key] = past[i];
    });
    const keep = new Set(list.map((x) => x.key));
    months = Object.fromEntries(Object.entries(months).filter(([k]) => keep.has(k)));
    if (missing.length > 0)
      try {
        await dash.storage.set('months', months);
      } catch (err) {
        dash.log('could not keep the monthly counts:', err?.code ?? err);
      }
    data = {
      active: Number(active?.total),
      list,
      thisMonth,
      groups: Array.isArray(groups?.data) ? groups.data : [],
      campaigns: Array.isArray(campaigns?.data) ? campaigns.data : [],
    };
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach MailerLite (${String(err?.code ?? 'error')}).`;
  }
}

/** A campaign's stats: on the campaign, or on its first email. */
const statsOf = (c) => c?.stats ?? (Array.isArray(c?.emails) ? c.emails[0]?.stats : null) ?? {};

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  if (!data) return;
  $('active').textContent = Number.isFinite(data.active) ? number(data.active) : '–';
  $('month').textContent = number(data.thisMonth);
  const series = data.list.map((x, i) => ({
    ...x,
    n: i === data.list.length - 1 ? data.thisMonth : (months[x.key] ?? 0),
  }));
  $('year').textContent = number(series.reduce((s, x) => s + x.n, 0));
  const opens = data.campaigns.map((c) => rate(statsOf(c).open_rate)).filter(Number.isFinite);
  $('open').textContent = opens.length ? pct(opens.reduce((a, b) => a + b, 0) / opens.length) : '–';
  $('when').textContent = `${String(data.groups.length)} groups`;

  $('growth').hidden = view !== 'Growth';
  $('list').hidden = view === 'Growth';
  if (view === 'Growth') drawGrowth(series);
  else $('list').replaceChildren(...(view === 'Groups' ? groupRows() : campaignRows()));
}

function drawGrowth(series) {
  const top = Math.max(...series.map((x) => x.n), 1);
  const w = 600 / series.length;
  const name = (x) =>
    new Date(x.y, x.m, 1).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
  $('bar-g').replaceChildren(
    ...series.map((x, i) => {
      const h = Math.max((x.n / top) * 96, 1);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (100 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      if (i === series.length - 1) rect.setAttribute('class', 'hi');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${name(x)}: ${number(x.n)} joined`;
      rect.append(tip);
      return rect;
    }),
  );
  $('labels').replaceChildren(
    ...series.map((x) => {
      const s = document.createElement('span');
      s.textContent = name(x);
      return s;
    }),
  );
  const best = series.reduce((a, b) => (b.n > a.n ? b : a));
  $('bars').setAttribute(
    'aria-label',
    `Sign-ups per month for 12 months, best ${name(best)} with ${number(best.n)}`,
  );
}

function row(title, value, meta, share) {
  const li = document.createElement('li');
  const a = document.createElement('span');
  a.className = 'main';
  a.textContent = title;
  const b = document.createElement('span');
  b.className = 'amount';
  b.textContent = value;
  const c = document.createElement('span');
  c.className = 'meta';
  c.textContent = meta;
  const bar = document.createElement('span');
  bar.className = 'fill';
  bar.style.width = `${String(Math.max(0, Math.min(Number.isFinite(share) ? share : 0, 100)))}%`;
  li.append(a, b, c, bar);
  return li;
}

function empty(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return [li];
}

function groupRows() {
  if (data.groups.length === 0) return empty('No groups yet.');
  return data.groups.map((g) => {
    const open = rate(g.open_rate);
    const extra = Number(g.unsubscribed_count);
    return row(
      String(g.name || 'Group'),
      `${number(Number(g.active_count) || 0)} active`,
      `${pct(open)} open · ${pct(rate(g.click_rate))} click${Number.isFinite(extra) && extra > 0 ? ` · ${number(extra)} unsubscribed` : ''}`,
      open,
    );
  });
}

function campaignRows() {
  if (data.campaigns.length === 0) return empty('No sent campaigns yet.');
  return data.campaigns.map((c) => {
    const s = statsOf(c);
    const open = rate(s.open_rate);
    const sent = Number(s.sent);
    const unsub = Number(s.unsubscribes_count);
    const subject = Array.isArray(c.emails) ? String(c.emails[0]?.subject ?? '') : '';
    return row(
      String(c.name || subject || 'Campaign'),
      `${pct(open)} open`,
      [
        when(c.finished_at ?? c.scheduled_for),
        Number.isFinite(sent) ? `${number(sent)} sent` : '',
        `${pct(rate(s.click_rate))} click`,
        Number.isFinite(unsub) ? `${number(unsub)} unsubscribed` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      open,
    );
  });
}

for (const name of VIEWS)
  $(`tab-${name}`).addEventListener('click', () => {
    view = name;
    render();
  });

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('months');
    if (saved && typeof saved === 'object')
      months = Object.fromEntries(
        Object.entries(saved).filter(([k, v]) => /^\d{4}-\d{2}$/u.test(k) && Number.isFinite(v)),
      );
  } catch {
    // nothing kept yet: count the past months once
  }
  dash.refresh(1800, load);
}

dash.onProps(() => {
  if (VIEWS.includes(String(dash.props.view))) view = String(dash.props.view);
  render();
});
void start();
