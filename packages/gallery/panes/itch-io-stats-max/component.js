// All your itch.io games side by side, every 30 minutes, with your API key as a placeholder. The
// pane keeps each day's totals in dash.storage (60 days) and the per-game totals from the end of
// yesterday, so it can show what is new today and draw new views, downloads or buys per day.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const KEEP = 60;
const SHOW = 30;
const METRICS = { Views: 0, Downloads: 1, Purchases: 2 };
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
/** days[YYYY-MM-DD] = [views, downloads, purchases, cents of the main currency] */
let days = {};
/** Per-game totals: latest = this run's, base = the last ones from before today. */
let latest = { date: '', games: {} };
let base = null;
let currency = 'USD';
let tab = '';

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function dayKey(t) {
  const d = new Date(t);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function money(cents, cur = currency) {
  try {
    const f = new Intl.NumberFormat('en', { style: 'currency', currency: cur });
    const digits = f.resolvedOptions().maximumFractionDigits ?? 2;
    return f.format(cents / 10 ** digits);
  } catch {
    return `${String(cents / 100)} ${cur}`;
  }
}

const big = (n) => (n >= 100000 ? compact.format(n) : fmt.format(n));

/** [views, downloads, purchases, cents in the main currency] of one game. */
function numbers(g) {
  const cents = (Array.isArray(g?.earnings) ? g.earnings : [])
    .filter((e) => e?.currency === currency)
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);
  return [
    Number(g?.views_count) || 0,
    Number(g?.downloads_count) || 0,
    Number(g?.purchases_count) || 0,
    cents,
  ];
}

function delta(id, now, before, asMoney = false) {
  const d = before === undefined ? null : now - before;
  $(id).textContent =
    d === null ? '' : d > 0 ? `+${asMoney ? money(d) : fmt.format(d)} today` : 'none new today';
  $(id).classList.toggle('up', Boolean(d && d > 0));
}

function renderChart() {
  const name = tab || String(dash.props.metric ?? 'Views');
  const index = METRICS[name] ?? 0;
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === name));
  const now = Date.now();
  const series = [];
  for (let i = SHOW - 1; i >= 0; i--) {
    const t = now - i * 86400000;
    const today = days[dayKey(t)];
    const before = days[dayKey(t - 86400000)];
    series.push({ t, v: today && before ? Math.max(0, today[index] - before[index]) : null });
  }
  const known = series.filter((s) => s.v !== null);
  const top = Math.max(1, ...known.map((s) => s.v));
  const w = 600 / SHOW;
  $('bars').replaceChildren(
    ...series.map((s, i) => {
      const h = s.v === null ? 0 : Math.max((s.v / top) * 74, 1);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (79 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      rect.setAttribute('class', i === SHOW - 1 ? 'today' : 'bar');
      const tip = document.createElementNS(SVG, 'title');
      const date = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(s.t);
      tip.textContent = s.v === null ? `${date}: not recorded` : `${date}: ${fmt.format(s.v)} new`;
      rect.append(tip);
      return rect;
    }),
  );
  const sum = known.reduce((a, s) => a + s.v, 0);
  $('chart-note').textContent = known.length
    ? `${fmt.format(sum)} new ${name.toLowerCase()} in ${String(known.length)} ${known.length === 1 ? 'day' : 'days'}`
    : 'Daily numbers start tomorrow';
  $('chart').setAttribute(
    'aria-label',
    known.length
      ? `New ${name.toLowerCase()} per day: ${String(sum)} over the ${String(known.length)} days recorded`
      : `New ${name.toLowerCase()} per day: nothing recorded yet`,
  );
}

function cell(text, cls) {
  const td = document.createElement('td');
  td.textContent = text;
  td.dataset.dashPrivate = '';
  if (cls) td.className = cls;
  return td;
}

function render(games) {
  const totals = [0, 0, 0, 0];
  for (const g of games) numbers(g).forEach((n, i) => (totals[i] += n));
  const baseTotals = base
    ? Object.values(base.games).reduce(
        (t, n) => t.map((v, i) => v + (Number(n?.[i]) || 0)),
        [0, 0, 0, 0],
      )
    : null;
  $('views').textContent = big(totals[0]);
  $('downloads').textContent = big(totals[1]);
  $('purchases').textContent = big(totals[2]);
  $('earnings').textContent = money(totals[3]);
  delta('views-d', totals[0], baseTotals?.[0]);
  delta('downloads-d', totals[1], baseTotals?.[1]);
  delta('purchases-d', totals[2], baseTotals?.[2]);
  delta('earnings-d', totals[3], baseTotals?.[3], true);

  const sorted = [...games].sort((a, b) => numbers(b)[0] - numbers(a)[0]);
  $('rows').replaceChildren(
    ...sorted.map((g) => {
      const [v, d, p, c] = numbers(g);
      const was = base?.games?.[g.id];
      const tr = document.createElement('tr');
      const name = document.createElement('th');
      name.scope = 'row';
      name.dataset.dashPrivate = '';
      const link = document.createElement('a');
      link.textContent = String(g?.title ?? 'Untitled');
      const url = String(g?.url ?? '');
      if (/^https?:\/\/[\w.-]+\.itch\.io\//u.test(url)) {
        link.href = url.replace(/^http:/u, 'https:');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      name.append(link);
      if (!g?.published) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'Draft';
        name.append(tag);
      }
      const plus = (n, i) =>
        was && n - (Number(was[i]) || 0) > 0 ? ` +${fmt.format(n - was[i])}` : '';
      tr.append(
        name,
        cell(`${big(v)}${plus(v, 0)}`, 'num'),
        cell(`${big(d)}${plus(d, 1)}`, 'num'),
        cell(`${fmt.format(p)}${plus(p, 2)}`, 'num'),
        cell(c ? money(c) : '–', 'num'),
        cell(v > 0 ? `${((d / v) * 100).toFixed(1)}%` : '–', 'num'),
      );
      return tr;
    }),
  );
}

async function load() {
  try {
    const res = await dash.fetch('https://api.itch.io/profile/games', {
      headers: { authorization: 'Bearer {{secrets.ITCH_KEY}}' },
    });
    if (res.status === 401 || res.status === 403)
      return say(`itch.io answered ${String(res.status)} — check the API key.`);
    if (!res.ok) return say(`itch.io answered ${String(res.status)} — trying again later.`);
    /** @type {any} */
    const body = await res.json();
    if (Array.isArray(body?.errors)) return say(`itch.io said: ${String(body.errors[0])}`);
    const games = Array.isArray(body?.games)
      ? body.games.filter((g) => g && g.id !== undefined)
      : [];
    // The currency with the most earnings is the one shown.
    const byCur = new Map();
    for (const g of games)
      for (const e of Array.isArray(g.earnings) ? g.earnings : [])
        if (typeof e?.currency === 'string')
          byCur.set(e.currency, (byCur.get(e.currency) ?? 0) + (Number(e.amount) || 0));
    currency = [...byCur].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';

    const today = dayKey(Date.now());
    if (latest.date && latest.date !== today)
      base = latest.date === dayKey(Date.now() - 86400000) ? { ...latest } : null;
    latest = { date: today, games: Object.fromEntries(games.map((g) => [g.id, numbers(g)])) };
    const totals = [0, 0, 0, 0];
    for (const g of games) numbers(g).forEach((n, i) => (totals[i] += n));
    days[today] = totals;
    days = Object.fromEntries(
      Object.entries(days)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-KEEP),
    );
    await dash.storage.set('itch', { days, latest, base }).catch(() => undefined);

    $('games').textContent =
      `itch.io · ${String(games.length)} ${games.length === 1 ? 'project' : 'projects'}`;
    render(games);
    renderChart();
    say(games.length === 0 ? 'No projects on itch.io yet.' : '');
    $('note').textContent =
      `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
  } catch (err) {
    say(`Could not reach itch.io (${String(err?.code ?? 'error')}).`);
  }
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('itch');
    if (saved && typeof saved.days === 'object') {
      days = saved.days ?? {};
      latest = saved.latest ?? latest;
      base = saved.base ?? null;
      // A base older than yesterday no longer means "today".
      if (base && base.date < dayKey(Date.now() - 86400000)) base = null;
    }
  } catch {
    // start a new record
  }
  dash.refresh(1800, load);
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = String(b.getAttribute('data-tab'));
    renderChart();
  });
dash.onProps(() => {
  tab = '';
  renderChart();
});
void start();
