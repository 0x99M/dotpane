// Asks Finnhub's IPO calendar once an hour (with your free key) for the days ahead and lists the
// IPOs by date: company, symbol, exchange, price range, shares offered, deal size and status.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const DAY = 86_400_000;
const DATE = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

let days = 30;
let showWithdrawn = false;
/** @type {any[]} */
let ipos = [];
let loaded = false;

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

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

function errorText(err) {
  if (err.status === 401 || err.status === 403)
    return `Finnhub answered ${err.status} — check the key`;
  if (err.status === 429) return 'Finnhub is limiting calls — trying again later';
  if (err.status) return `Finnhub answered ${err.status}`;
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Finnhub took too long — trying again soon';
  return err.code ? `Finnhub call failed (${err.code})` : 'Could not read the IPO calendar';
}

/** $1.2B, $640M, $85M. */
function big(v) {
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v >= 1e9) return `$${(v / 1e9).toLocaleString('en-US', { maximumFractionDigits: 1 })}B`;
  if (v >= 1e6) return `$${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 })}M`;
  return `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function shares(v) {
  if (!Number.isFinite(v) || v <= 0) return '';
  return v >= 1e6
    ? `${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })}M shares`
    : `${v.toLocaleString('en-US')} shares`;
}

function priceText(p) {
  const text = String(p ?? '').trim();
  if (!text) return 'Price TBA';
  return text
    .split('-')
    .map((x) => `$${x.trim()}`)
    .join('–');
}

function draw() {
  if (!loaded) return;
  const today = iso(Date.now());
  const shown = ipos
    .filter((i) => showWithdrawn || i.status !== 'withdrawn')
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  $('count').textContent = `${shown.length} in ${days} days`;
  if (shown.length === 0) {
    $('list').replaceChildren(el('li', 'empty', 'No IPOs scheduled in this window.'));
    return;
  }
  const rows = [];
  let last = '';
  for (const ipo of shown) {
    const day = String(ipo.date ?? '').slice(0, 10);
    if (day !== last) {
      last = day;
      const ms = Date.parse(`${day}T00:00:00Z`);
      const label = Number.isFinite(ms) ? DATE.format(ms) : 'Date TBA';
      rows.push(
        el('li', `day${day === today ? ' today' : ''}`, day === today ? `Today · ${label}` : label),
      );
    }
    const li = el('li', 'ipo');
    const status = String(ipo.status ?? 'expected');
    const meta = el('span', 'meta');
    meta.append(
      el('span', `status ${status}`, status),
      [
        ipo.symbol,
        ipo.exchange,
        shares(Number(ipo.numberOfShares)),
        big(Number(ipo.totalSharesValue)),
      ]
        .filter(Boolean)
        .join(' · '),
    );
    li.append(
      el('span', 'name', String(ipo.name ?? ipo.symbol ?? 'Unnamed company')),
      el('span', 'price', priceText(ipo.price)),
      meta,
    );
    rows.push(li);
  }
  $('list').replaceChildren(...rows);
}

async function load() {
  const asked = days;
  try {
    const now = Date.now();
    const url = `https://finnhub.io/api/v1/calendar/ipo?from=${iso(now)}&to=${iso(now + asked * DAY)}`;
    const res = await dash.fetch(url, {
      headers: { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' },
      cache: 3600,
    });
    if (!res.ok) throw Object.assign(new Error('Finnhub'), { status: res.status });
    /** @type {any} */
    const body = await res.json();
    if (asked !== days) return;
    ipos = Array.isArray(body?.ipoCalendar) ? body.ipoCalendar : [];
    loaded = true;
    draw();
    say(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  } catch (err) {
    if (asked === days) say(errorText(err), true);
  }
}

function setProps(props) {
  const n = Math.round(Number(props.days ?? 30));
  days = Number.isFinite(n) ? Math.min(90, Math.max(7, n)) : 30;
  showWithdrawn = props.showWithdrawn === true;
}

setProps(dash.props);
dash.refresh(3600, load);
dash.onProps((props) => {
  const before = days;
  setProps(props);
  if (days !== before) load();
  else draw();
});
