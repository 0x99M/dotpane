// Every 30 minutes, three beehiiv calls: the publication's stats, the newest 100 subscriptions
// (counted per day in dash.storage, so only new ones are added) and the latest sent posts.
// Draws sign-ups per day and lists posts with their open and click rates.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.beehiiv.com/v2/publications/';
const HEADERS = { authorization: 'Bearer {{secrets.BEEHIIV_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400;
const KEEP_DAYS = 31;
const number = (n) => new Intl.NumberFormat().format(n);

class Answer extends Error {}

/**
 * newest: created time (unix s) of the newest subscription counted; ids: ids counted at that
 * second; from: unix time the days are complete from; days[YYYY-MM-DD] = sign-ups.
 * @type {{ publication: string, newest: number, ids: string[], from: number, days: Record<string, number> } | null}
 */
let ledger = null;
/** @type {{ publication: string, days: Record<string, number> } | null} */
let counts = null;
let stats = null;
let pubName = '';
let posts = [];

function rateOf(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  return n > 0 && n <= 1 ? n * 100 : n;
}

const pct = (n) => (Number.isFinite(n) ? `${n.toFixed(1)}%` : '–');

function dayKey(unix) {
  const d = new Date(unix * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const dateText = (unix) =>
  new Date(unix * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `beehiiv answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : res.status === 404 ? ' — check the publication ID' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function addSignups(publication, list, hasMore) {
  const now = Math.floor(Date.now() / 1000);
  const subs = list.filter((s) => s && Number.isFinite(Number(s.created)));
  const fresh = !ledger || ledger.publication !== publication;
  if (fresh) ledger = { publication, newest: 0, ids: [], from: now - KEEP_DAYS * DAY, days: {} };
  const added = subs.filter(
    (s) =>
      Number(s.created) > ledger.newest ||
      (Number(s.created) === ledger.newest && !ledger.ids.includes(String(s.id))),
  );
  const oldest = subs[subs.length - 1];
  // More than one page came in since the last read (or the first read was cut short):
  // the days before the oldest one we saw are not complete.
  if (hasMore && oldest && added.length === subs.length) {
    const from = Number(oldest.created);
    if (fresh || from > ledger.from) {
      ledger.from = Math.max(ledger.from, from);
      const first = dayKey(from);
      ledger.days = Object.fromEntries(Object.entries(ledger.days).filter(([k]) => k >= first));
    }
  }
  for (const s of added) {
    const k = dayKey(Number(s.created));
    ledger.days[k] = (ledger.days[k] ?? 0) + 1;
  }
  const top = Math.max(ledger.newest, ...subs.map((s) => Number(s.created)));
  ledger.ids = [
    ...new Set([
      ...(top === ledger.newest ? ledger.ids : []),
      ...subs.filter((s) => Number(s.created) === top).map((s) => String(s.id)),
    ]),
  ].slice(-50);
  ledger.newest = top;
  const oldestKept = dayKey(now - KEEP_DAYS * DAY);
  ledger.days = Object.fromEntries(Object.entries(ledger.days).filter(([k]) => k >= oldestKept));
}

function keepCount(publication, active) {
  if (!counts || counts.publication !== publication) counts = { publication, days: {} };
  counts.days[dayKey(Date.now() / 1000)] = active;
  const keep = Object.keys(counts.days).sort().slice(-90);
  counts.days = Object.fromEntries(keep.map((k) => [k, counts.days[k]]));
}

async function save() {
  try {
    await dash.storage.set('ledger', ledger);
    await dash.storage.set('counts', counts);
  } catch (err) {
    dash.log('could not keep the daily counts:', err?.code ?? err);
  }
}

async function load() {
  const publication = String(dash.props.publicationId ?? '').trim();
  if (!/^pub_[A-Za-z0-9-]{4,64}$/u.test(publication)) {
    note.textContent = 'Add your publication ID (pub_…) in the settings.';
    return;
  }
  try {
    const [pub, subs, list] = await Promise.all([
      get(`${publication}?expand%5B%5D=stats`),
      get(`${publication}/subscriptions?limit=100&order_by=created&direction=desc`),
      get(
        `${publication}/posts?expand%5B%5D=stats&status=confirmed&order_by=publish_date&direction=desc&limit=8`,
      ),
    ]);
    pubName = String(pub?.data?.name || 'beehiiv growth');
    stats = pub?.data?.stats ?? {};
    const data = Array.isArray(subs?.data) ? subs.data : [];
    const more = subs?.has_more === true || Number(subs?.total_pages) > 1;
    addSignups(publication, data, more);
    const active = Number(stats.active_subscriptions);
    if (Number.isFinite(active)) keepCount(publication, active);
    posts = Array.isArray(list?.data) ? list.data : [];
    await save();
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach beehiiv (${String(err?.code ?? 'error')}).`;
  }
}

function render() {
  $('name').textContent = pubName;
  const s = stats ?? {};
  const show = (id, v) => {
    const n = Number(v);
    $(id).textContent = Number.isFinite(n) ? number(n) : '–';
  };
  show('active', s.active_subscriptions);
  show('premium', s.active_premium_subscriptions);
  $('open').textContent = pct(rateOf(s.average_open_rate));
  $('click').textContent = pct(rateOf(s.average_click_rate));

  // Change in active subscribers over the days kept.
  const keys = Object.keys(counts?.days ?? {}).sort();
  if (keys.length > 1) {
    const diff = counts.days[keys[keys.length - 1]] - counts.days[keys[0]];
    $('growth').textContent =
      `Active ${diff >= 0 ? '+' : '−'}${number(Math.abs(diff))} since ${dateText(Date.parse(keys[0]) / 1000)}`;
  } else $('growth').textContent = '';

  const count = String(dash.props.days) === '14 days' ? 14 : 30;
  const now = Date.now() / 1000;
  const fromKey = ledger ? dayKey(ledger.from) : dayKey(now);
  const series = [];
  for (let i = count - 1; i >= 0; i--) {
    const t = now - i * DAY;
    const k = dayKey(t);
    series.push({ t, n: ledger?.days[k] ?? 0, known: k >= fromKey });
  }
  const total = series.reduce((a, x) => a + x.n, 0);
  const partial = series[0] && !series[0].known;
  $('new-label').textContent = `Sign-ups · ${String(count)} days`;
  $('new').textContent = `${number(total)}${partial ? '+' : ''}`;
  $('chart-title').textContent = `Sign-ups per day · ${String(count)} days`;
  $('first-day').textContent =
    partial && ledger ? `Counted since ${dateText(ledger.from)}` : dateText(series[0].t);
  const best = series.reduce((a, b) => (b.n > a.n ? b : a));
  $('best').textContent = best.n > 0 ? `Best ${dateText(best.t)} · ${number(best.n)}` : '';

  const top = Math.max(...series.map((x) => x.n), 1);
  const w = 600 / count;
  $('bar-g').replaceChildren(
    ...series.map((x, i) => {
      const h = x.known ? Math.max((x.n / top) * 96, 1) : 0;
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (100 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      if (i === count - 1) rect.setAttribute('class', 'hi');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = x.known
        ? `${dateText(x.t)}: ${number(x.n)} ${x.n === 1 ? 'sign-up' : 'sign-ups'}`
        : `${dateText(x.t)}: not counted yet`;
      rect.append(tip);
      return rect;
    }),
  );
  $('bars').setAttribute(
    'aria-label',
    `Sign-ups per day for ${String(count)} days: ${number(total)} in total`,
  );

  const rows = posts.map((p) => {
    const email = p?.stats?.email ?? {};
    const open = rateOf(email.open_rate);
    const click = rateOf(email.click_rate);
    const li = document.createElement('li');
    const title = document.createElement('a');
    title.className = 'title';
    title.textContent = String(p?.title || 'Untitled post');
    try {
      const u = new URL(String(p?.web_url ?? ''));
      if (u.protocol === 'https:') {
        title.href = u.href;
        title.target = '_blank';
        title.rel = 'noopener noreferrer';
      }
    } catch {
      // no link
    }
    const rates = document.createElement('span');
    rates.className = 'num';
    rates.textContent = `${pct(open)} open · ${pct(click)} click`;
    const meta = document.createElement('span');
    meta.className = 'meta';
    const when = Number(p?.publish_date);
    const sent = Number(email.recipients);
    meta.textContent = [
      Number.isFinite(when) && when > 0 ? dateText(when) : '',
      Number.isFinite(sent) ? `${number(sent)} recipients` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const bar = document.createElement('span');
    bar.className = 'fill';
    bar.style.width = `${String(Math.min(Number.isFinite(open) ? open : 0, 100))}%`;
    li.append(title, rates, meta, bar);
    return li;
  });
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No sent posts yet.';
    rows.push(li);
  }
  $('posts').replaceChildren(...rows);
}

async function start() {
  try {
    /** @type {any} */
    const l = await dash.storage.get('ledger');
    if (l && typeof l.publication === 'string' && l.days) ledger = l;
    /** @type {any} */
    const c = await dash.storage.get('counts');
    if (c && typeof c.publication === 'string' && c.days) counts = c;
  } catch {
    // nothing kept yet
  }
  dash.refresh(1800, load);
}

dash.onProps(() => {
  if (stats) render();
  void load();
});
void start();
