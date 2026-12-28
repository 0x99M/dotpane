// Shows one stock's Finnhub quote: price, change since yesterday's close, open, day range and
// previous close. It asks every 5 minutes while the US market is open and hourly otherwise.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
let symbol = '';
let last = 0;

/** Regular US trading hours: Monday to Friday, 9:30 to 16:00 New York time. */
function marketOpen(now = new Date()) {
  const p = Object.fromEntries(ET.formatToParts(now).map((x) => [x.type, x.value]));
  if (p.weekday === 'Sat' || p.weekday === 'Sun') return false;
  const min = Number(p.hour) * 60 + Number(p.minute);
  return min >= 570 && min < 960;
}

function num(v, digits = 2) {
  if (!Number.isFinite(v)) return '–';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
/** Prices below 1 (some crypto) keep four significant digits instead of rounding to 0.00. */
const px = (v) =>
  Number.isFinite(v) && Math.abs(v) < 1 && v !== 0
    ? v.toLocaleString('en-US', { maximumSignificantDigits: 4 })
    : num(v);

const signed = (v, digits = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), digits)}`;

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Finnhub took too long — trying again soon';
  return `Finnhub call failed (${code})`;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

async function load() {
  const asked = symbol;
  $('symbol').textContent = asked;
  const open = marketOpen();
  $('state').textContent = open ? 'Market open' : 'Market closed';
  $('state').className = open ? 'open' : '';
  try {
    const res = await dash.fetch(
      `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(asked)}`,
      {
        headers: { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' },
        cache: 60,
      },
    );
    if (asked !== symbol) return;
    if (!res.ok) {
      const hint =
        res.status === 401 || res.status === 403 ? ' — check the key and the symbol' : '';
      return say(`Finnhub answered ${res.status}${hint}`, true);
    }
    /** @type {{ c: number, d: number | null, dp: number | null, h: number, l: number, o: number, pc: number, t: number }} */
    const q = /** @type {any} */ (await res.json());
    if (!q || !Number.isFinite(q.c) || q.c <= 0) {
      $('price').textContent = '–';
      $('change').textContent = '';
      for (const id of ['open', 'range', 'prev']) $(id).textContent = '–';
      return say(`No quote for ${asked} — check the symbol`, true);
    }
    $('price').textContent = px(q.c);
    const d = Number.isFinite(q.d) ? q.d : q.c - q.pc;
    const dp = Number.isFinite(q.dp) ? q.dp : q.pc > 0 ? (d / q.pc) * 100 : 0;
    const change = $('change');
    change.className = `change ${d > 0 ? 'up' : d < 0 ? 'down' : ''}`;
    change.textContent = `${d > 0 ? '▲' : d < 0 ? '▼' : '■'} ${signed(d)} (${signed(dp)}%) today`;
    $('open').textContent = px(q.o);
    $('range').textContent = q.l > 0 && q.h > 0 ? `${px(q.l)} – ${px(q.h)}` : '–';
    $('prev').textContent = px(q.pc);
    const at = Number.isFinite(q.t) && q.t > 0 ? new Date(q.t * 1000) : null;
    const today = new Date().toDateString();
    const when = at
      ? at.toDateString() === today
        ? TIME.format(at)
        : `${DAY.format(at)}, ${TIME.format(at)}`
      : TIME.format(new Date());
    say(`Last price at ${when}`);
  } catch (err) {
    if (asked === symbol) say(err.code ? dashText(err.code) : 'Could not read the quote', true);
  }
}

function tick(force = false) {
  const wait = marketOpen() ? 290_000 : 3_590_000;
  if (!force && Date.now() - last < wait) return;
  last = Date.now();
  return load();
}

function setProps(props) {
  symbol =
    String(props.symbol ?? '')
      .trim()
      .toUpperCase() || 'AAPL';
}

setProps(dash.props);
dash.refresh(300, () => tick());
dash.onProps((props) => {
  setProps(props);
  tick(true);
});
