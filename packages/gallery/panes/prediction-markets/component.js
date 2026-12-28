// Every 10 minutes asks Manifold (keyless) for open yes/no markets, sorted and filtered as set in
// the props, and lists each question with the crowd's chance of YES, today's trading and the close.
const API = 'https://api.manifold.markets/v0/search-markets';
const SORTS = {
  'Most traded today': '24-hour-vol',
  'Most popular': 'most-popular',
  'Most liquid': 'liquidity',
  'Closing soon': 'close-date',
  Newest: 'newest',
};
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let sort = 'Most traded today';
let topic = '';
let count = 8;
let round = 0;

function mana(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'Ṁ0';
  if (v >= 1e6) return `Ṁ${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `Ṁ${Math.round(v / 1e3)}k`;
  return `Ṁ${Math.round(v)}`;
}

function until(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'no close date';
  const h = (ms - Date.now()) / 3_600_000;
  if (h < 0) return 'closed';
  if (h < 1) return 'closes within the hour';
  if (h < 48) return `closes in ${Math.round(h)} h`;
  if (h < 24 * 400) return `closes in ${Math.round(h / 24)} d`;
  return `closes ${new Date(ms).getFullYear()}`;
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
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Manifold took too long — trying again soon';
  return `Manifold call failed (${code})`;
}

function row(/** @type {any} */ m) {
  const li = el('li');
  const b = /** @type {HTMLButtonElement} */ (el('button', 'market'));
  b.type = 'button';
  const p = typeof m.probability === 'number' ? Math.round(m.probability * 100) : NaN;
  const q = el('span', 'q', String(m.question ?? 'Untitled market'));
  const prob = el('span', 'prob', Number.isFinite(p) ? `${p}%` : '–');
  prob.append(el('small', '', 'chance'));
  const bar = el('span', 'bar');
  const fill = el('span');
  fill.style.width = `${Number.isFinite(p) ? p : 0}%`;
  bar.append(fill);
  const traders = Number(m.uniqueBettorCount);
  const meta = el(
    'span',
    'meta',
    `${mana(m.volume24Hours)} today · ${Number.isFinite(traders) ? traders.toLocaleString('en-US') : 0} traders · ${until(m.closeTime)}`,
  );
  const qWrap = el('span');
  qWrap.append(q, bar);
  b.append(qWrap, prob, meta);
  b.title = `${String(m.question ?? '')} — open on Manifold`;
  const url = String(m.url ?? '');
  b.addEventListener('click', () => {
    if (url.startsWith('https://manifold.markets/')) void dash.openLink(url);
  });
  li.append(b);
  return li;
}

async function load() {
  const mine = ++round;
  const params = new URLSearchParams({
    term: topic,
    sort: SORTS[sort] ?? '24-hour-vol',
    filter: 'open',
    contractType: 'BINARY',
    limit: String(count),
  });
  $('what').textContent = topic ? `“${topic}” · ${sort.toLowerCase()}` : sort;
  try {
    const res = await dash.fetch(`${API}?${params}`, { cache: 300 });
    if (mine !== round) return;
    if (!res.ok) return say(`Manifold answered ${res.status} — trying again later`, true);
    /** @type {any} */
    const list = await res.json();
    const markets = Array.isArray(list) ? list.slice(0, count) : [];
    $('markets').replaceChildren(
      ...(markets.length
        ? markets.map(row)
        : [el('li', 'empty', topic ? `No open markets match “${topic}”.` : 'No open markets.')]),
    );
    say(
      `Manifold, play money · updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    );
  } catch (err) {
    if (mine !== round) return;
    say(err.code ? dashText(err.code) : 'Could not read Manifold', true);
  }
}

function setProps(props) {
  sort = String(props.sort ?? 'Most traded today');
  if (!(sort in SORTS)) sort = 'Most traded today';
  topic = String(props.topic ?? '')
    .trim()
    .slice(0, 100);
  const n = Math.round(Number(props.count ?? 8));
  count = Number.isFinite(n) ? Math.min(20, Math.max(1, n)) : 8;
}

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  load();
});
