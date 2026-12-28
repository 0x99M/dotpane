// A Wise profile at a glance. Every 10 minutes: balances (jars included) and the 20 latest
// activities. Hourly: today's rate from each other currency to the home currency (for the total)
// and the daily history of one rate pair. Profile ids are looked up once a day (dash.storage).
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.transferwise.com';
const HEADERS = { authorization: 'Bearer {{secrets.WISE_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3_600_000;
const DAYS = { '30 days': 30, '90 days': 90, '1 year': 365 };
const DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const LONG = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const CODE = /^[A-Z]{3}$/u;

let kind = 'PERSONAL';
let home = 'EUR';
let source = 'EUR';
let target = 'USD';
let range = '90 days';
/** @type {any[]} */
let balances = [];
/** currency → { rate, at } (rate to the home currency) */
const toHome = new Map();
/** `${source}-${target}-${range}` → { points: [ms, rate][], at } */
const histories = new Map();

function money(value, currency) {
  if (!Number.isFinite(value)) return '–';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

const rateText = (r) =>
  Number.isFinite(r) ? r.toLocaleString('en-US', { maximumSignificantDigits: 5 }) : '–';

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

/** @returns {Promise<any>} */
async function get(path, cache = 0) {
  const res = await dash.fetch(
    `${API}${path}`,
    cache ? { headers: HEADERS, cache } : { headers: HEADERS },
  );
  if (!res.ok) throw Object.assign(new Error('Wise'), { status: res.status });
  return res.json();
}

function errorText(err) {
  if (err.status === 401) return 'Wise answered 401 — check the token';
  if (err.status === 403) return 'Wise answered 403 — this token cannot read this';
  if (err.status) return `Wise answered ${err.status}`;
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Wise token in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Wise took too long — trying again soon';
  return err.code ? `Wise call failed (${err.code})` : 'Could not read your Wise account';
}

/** Wise activity text carries <strong>, <positive>, <negative> and <strikethrough> tags. */
function rich(text) {
  const out = document.createDocumentFragment();
  const open = new Set();
  const decode = (s) =>
    s
      .replace(/<[^>]*>/gu, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&amp;', '&');
  for (const part of String(text ?? '').split(
    /(<\/?(?:strong|positive|negative|strikethrough)>)/u,
  )) {
    const tag = /^<(\/?)(strong|positive|negative|strikethrough)>$/u.exec(part);
    if (tag) {
      if (tag[1]) open.delete(tag[2]);
      else open.add(tag[2]);
      continue;
    }
    const plain = decode(part);
    if (!plain) continue;
    if (open.size === 0) {
      out.append(plain);
      continue;
    }
    const node = el(open.has('strong') ? 'b' : 'span', '', plain);
    node.className = [
      open.has('positive') ? 'positive' : '',
      open.has('strikethrough') ? 'struck' : '',
    ]
      .filter(Boolean)
      .join(' ');
    out.append(node);
  }
  return out;
}

async function profile() {
  /** @type {any} */
  const saved = await dash.storage.get('profiles');
  const today = new Date().toISOString().slice(0, 10);
  let list = saved?.at === today && Array.isArray(saved.list) ? saved.list : [];
  if (list.length === 0) {
    const body = await get('/v2/profiles');
    list = (Array.isArray(body) ? body : []).map((p) => ({
      id: p.id,
      type: String(p.type ?? '').toUpperCase(),
      name: String(p.fullName ?? p.businessName ?? p.details?.name ?? ''),
    }));
    await dash.storage.set('profiles', { at: today, list });
  }
  return list.find((p) => p.type === kind) ?? list[0] ?? null;
}

async function loadRates() {
  const now = Date.now();
  const currencies = [...new Set(balances.map((b) => b.currency))].filter(
    (c) => c !== home && CODE.test(c),
  );
  await Promise.all(
    currencies.map(async (c) => {
      if (now - (toHome.get(c)?.at ?? 0) < HOUR - 60_000) return;
      const body = await get(`/v1/rates?source=${c}&target=${home}`, 3600);
      const rate = Array.isArray(body) ? Number(body[0]?.rate) : NaN;
      if (Number.isFinite(rate)) toHome.set(c, { rate, at: now });
    }),
  );
}

async function loadHistory() {
  const key = `${source}-${target}-${range}`;
  if (Date.now() - (histories.get(key)?.at ?? 0) < HOUR - 60_000) return;
  const days = DAYS[range] ?? 90;
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const body = await get(
    `/v1/rates?source=${source}&target=${target}&from=${from}&to=${to}&group=day`,
    3600,
  );
  const points = (Array.isArray(body) ? body : [])
    .map((r) => [
      Date.parse(String(r.time).replace(/([+-]\d{2})(\d{2})$/u, '$1:$2')),
      Number(r.rate),
    ])
    .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .sort((a, b) => a[0] - b[0]);
  histories.set(key, { points, at: Date.now() });
}

function drawBalances() {
  let total = 0;
  let missing = 0;
  const rows = [...balances].sort((a, b) =>
    a.type === b.type ? 0 : a.type === 'SAVINGS' ? 1 : -1,
  );
  $('balances').replaceChildren(
    ...rows.map((b) => {
      const value = b.amount.value;
      const rate = b.currency === home ? 1 : toHome.get(b.currency)?.rate;
      if (Number.isFinite(rate)) total += value * rate;
      else missing += 1;
      const li = el('li', b.type === 'SAVINGS' ? 'jar' : '');
      li.dataset.dashPrivate = '';
      const name = el('span', 'name');
      name.append(
        el('span', 'code', b.currency),
        b.type === 'SAVINGS'
          ? `${b.icon?.value ? `${b.icon.value} ` : ''}${b.name ?? 'Jar'}`
          : 'Balance',
      );
      li.append(name, el('span', 'amt', money(value, b.currency)));
      const reserved = b.reservedAmount?.value;
      li.append(
        el(
          'small',
          '',
          Number.isFinite(reserved) && reserved > 0
            ? `${money(reserved, b.currency)} reserved`
            : '',
        ),
      );
      li.append(
        el(
          'small',
          'right',
          b.currency !== home && Number.isFinite(rate) ? `≈ ${money(value * rate, home)}` : '',
        ),
      );
      return li;
    }),
  );
  $('total').textContent = balances.length ? money(total, home) : '–';
  $('totalNote').textContent = balances.length
    ? `Total in ${home} at today's Wise rates${missing ? ` · ${missing} without a rate` : ''}`
    : 'No balances yet';
}

function drawHistory() {
  for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('button[data-range]')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.range === range));
  $('pairName').textContent = `${source} → ${target}`;
  const points = histories.get(`${source}-${target}-${range}`)?.points ?? [];
  const svg = $('chart');
  const last = points.at(-1);
  $('rate').textContent = last ? rateText(last[1]) : '–';
  if (points.length < 2) {
    svg.replaceChildren();
    for (const id of ['hi', 'lo', 'from', 'to', 'rateChange']) $(id).textContent = '';
    return;
  }
  const vals = points.map((p) => p[1]);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || hi * 0.01 || 1;
  const x0 = points[0][0];
  const x1 = last[0];
  const x = (t) => ((t - x0) / (x1 - x0 || 1)) * 400;
  const y = (v) => 120 - ((v - lo + pad) / (hi - lo + 2 * pad)) * 120;
  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`)
    .join('');
  const area = document.createElementNS(SVG, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', `${d}L400,120L0,120Z`);
  const line = document.createElementNS(SVG, 'path');
  line.setAttribute('class', 'line');
  line.setAttribute('d', d);
  svg.replaceChildren(area, line);
  svg.setAttribute('aria-label', `${source} to ${target} over ${range}`);
  $('hi').textContent = rateText(hi);
  $('lo').textContent = rateText(lo);
  $('from').textContent = LONG.format(new Date(x0));
  $('to').textContent = LONG.format(new Date(x1));
  const pct = ((last[1] - points[0][1]) / points[0][1]) * 100;
  $('rateChange').textContent = Number.isFinite(pct)
    ? `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}% in ${range}`
    : '';
}

function drawActivity(list) {
  $('activity').replaceChildren(
    ...list.map((a) => {
      const li = el('li');
      li.dataset.dashPrivate = '';
      const title = el('span', 'title');
      title.append(rich(a.title));
      const status = String(a.status ?? '');
      if (status && status !== 'COMPLETED')
        title.append(
          el(
            'span',
            'status',
            status === 'REQUIRES_ATTENTION'
              ? 'Action needed'
              : status.replace('_', ' ').toLowerCase(),
          ),
        );
      const amt = el('span', 'amt');
      amt.append(rich(a.primaryAmount));
      const when = Date.parse(String(a.createdOn ?? ''));
      const desc = [
        a.description ? String(a.description) : '',
        Number.isFinite(when) ? DATE.format(new Date(when)) : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const second = el('small', 'right');
      second.append(rich(a.secondaryAmount));
      li.append(title, amt, el('small', '', desc), second);
      return li;
    }),
  );
  if (list.length === 0) $('activity').replaceChildren(el('li', '', 'No activity yet'));
}

async function load() {
  try {
    const p = await profile();
    if (!p) return say('No Wise profile found for this token', true);
    $('who').textContent = p.name || (p.type === 'BUSINESS' ? 'Business' : 'Personal');
    const [body, activity] = await Promise.all([
      get(`/v4/profiles/${encodeURIComponent(p.id)}/balances?types=STANDARD,SAVINGS`),
      get(`/v1/profiles/${encodeURIComponent(p.id)}/activities?size=20`),
    ]);
    balances = (Array.isArray(body) ? body : []).filter(
      (b) =>
        b.visible !== false && Number.isFinite(b.amount?.value) && typeof b.currency === 'string',
    );
    drawActivity(Array.isArray(activity?.activities) ? activity.activities : []);
    const extra = await Promise.allSettled([loadRates(), loadHistory()]);
    drawBalances();
    drawHistory();
    const failed = extra.find((r) => r.status === 'rejected');
    const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    if (failed && failed.status === 'rejected') say(`Rates: ${errorText(failed.reason)}`, true);
    else say(`Updated ${now}`);
  } catch (err) {
    say(errorText(err), true);
  }
}

function code(v, fallback) {
  const c = String(v ?? '')
    .trim()
    .toUpperCase();
  return CODE.test(c) ? c : fallback;
}

function setProps(props) {
  kind = props.profile === 'Business' ? 'BUSINESS' : 'PERSONAL';
  home = code(props.home, 'EUR');
  source = code(props.source, 'EUR');
  target = code(props.target, 'USD');
  range = String(props.range) in DAYS ? String(props.range) : '90 days';
}

for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('button[data-range]')
))
  b.addEventListener('click', () => {
    range = b.dataset.range;
    drawHistory();
    loadHistory()
      .then(drawHistory)
      .catch((err) => say(`Rates: ${errorText(err)}`, true));
  });

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  toHome.clear();
  void load();
});
