// Mercury cash flow. Every 10 minutes reads your accounts; every 30 minutes up to 500 transactions
// per account (at most 4) for the last 30 or 90 days. Shows weekly money in and out, burn and
// runway, top payees and a searchable list. Uses your read-only token as a placeholder.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.mercury.com/api/v1';
const HEADERS = { authorization: 'Bearer {{secrets.MERCURY_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const TX_EVERY = 30 * 60_000;
const MAX_ACCOUNTS = 4;
const SKIP = new Set(['failed', 'cancelled', 'reversed', 'blocked']);
const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

let days = 90;
let wanted = '';
let query = '';
/** @type {any[]} */
let accounts = [];
/** account id → { list, at, days } */
const txCache = new Map();
/** @type {any[]} */
let txs = [];
let loaded = false;

const usd = (v, sign = false) =>
  Number.isFinite(v)
    ? v.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: Math.abs(v) >= 10_000 ? 0 : 2,
        signDisplay: sign ? 'exceptZero' : 'auto',
      })
    : '–';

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
  if (err.status === 401) return 'Mercury answered 401 — check the token';
  if (err.status === 403) return 'Mercury answered 403 — this token cannot read this';
  if (err.status === 429) return 'Mercury is limiting calls — trying again later';
  if (err.status) return `Mercury answered ${err.status}`;
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Mercury token in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Mercury took too long — trying again soon';
  return err.code ? `Mercury call failed (${err.code})` : 'Could not read your Mercury account';
}

/** @returns {Promise<any>} */
async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) throw Object.assign(new Error('Mercury'), { status: res.status });
  return res.json();
}

function startDay() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d;
}

const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const when = (t) => Date.parse(t.postedAt ?? t.createdAt ?? '');
const payee = (t) =>
  String(t.counterpartyNickname || t.counterpartyName || t.bankDescription || '');

function chosen() {
  const open = accounts.filter((a) => a.status === 'active' && (a.type ?? 'mercury') === 'mercury');
  const w = wanted.toLowerCase();
  if (!w) return open.slice(0, MAX_ACCOUNTS);
  return open
    .filter((a) =>
      [a.nickname, a.name, String(a.accountNumber ?? '').slice(-4)].some(
        (s) => s && String(s).toLowerCase().includes(w),
      ),
    )
    .slice(0, MAX_ACCOUNTS);
}

function drawChart(list, from) {
  const weeks = Math.ceil(days / 7);
  const end = new Date();
  end.setHours(24, 0, 0, 0);
  const ins = new Array(weeks).fill(0);
  const outs = new Array(weeks).fill(0);
  for (const t of list) {
    const i = weeks - 1 - Math.floor((end.getTime() - when(t)) / WEEK);
    if (i < 0 || i >= weeks) continue;
    const amount = Number(t.amount) || 0;
    if (amount > 0) ins[i] += amount;
    else outs[i] -= amount;
  }
  const peak = Math.max(...ins, ...outs, 1);
  const slot = 400 / weeks;
  const bars = [];
  for (let i = 0; i < weeks; i += 1) {
    for (const [k, v] of [
      [0, ins[i]],
      [1, outs[i]],
    ]) {
      const h = (v / peak) * 94;
      const rect = /** @type {SVGElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', String(i * slot + slot * 0.12 + k * slot * 0.38));
      rect.setAttribute('width', String(slot * 0.36));
      rect.setAttribute('y', String(100 - h));
      rect.setAttribute('height', String(h));
      rect.setAttribute('fill', k === 0 ? '#c9f24d' : '#1a1c1f');
      if (k === 0) rect.setAttribute('stroke', '#3f5800');
      rect.setAttribute('vector-effect', 'non-scaling-stroke');
      const title = /** @type {SVGElement} */ (document.createElementNS(SVG, 'title'));
      const wk = new Date(end.getTime() - (weeks - i) * WEEK);
      title.textContent = `Week of ${SHORT.format(wk)}: ${k === 0 ? 'in' : 'out'} ${usd(v)}`;
      rect.append(title);
      bars.push(rect);
    }
  }
  $('chart').replaceChildren(...bars);
  $('chartTitle').textContent = `Per week, last ${days} days`;
  $('from').textContent = SHORT.format(from);
  $('peak').textContent = `Top week ${usd(peak)}`;
}

function drawPayees(list) {
  const sums = new Map();
  for (const t of list) {
    const amount = Number(t.amount) || 0;
    if (amount >= 0) continue;
    const name = payee(t) || 'Other';
    sums.set(name, (sums.get(name) ?? 0) - amount);
  }
  const rows = [...sums.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const top = rows[0]?.[1] || 1;
  $('payees').replaceChildren(
    ...(rows.length
      ? rows.map(([name, sum]) => {
          const li = el('li');
          const track = el('span', 'track');
          const fill = el('span', 'fill');
          fill.style.width = `${Math.max(2, (sum / top) * 100)}%`;
          track.append(fill);
          li.append(el('span', 'label', name), el('span', 'amt', usd(sum)), track);
          return li;
        })
      : [el('li', 'muted', 'Nothing paid out in this window.')]),
  );
}

function drawList() {
  const q = query.toLowerCase();
  const names = new Map(accounts.map((a) => [a.id, String(a.nickname || a.name || '')]));
  const shown = txs
    .filter(
      (t) =>
        !q ||
        [payee(t), t.bankDescription, t.note, t.externalMemo, t.mercuryCategory].some(
          (s) => s && String(s).toLowerCase().includes(q),
        ),
    )
    .slice(0, 100);
  if (shown.length === 0) {
    $('txs').replaceChildren(el('li', 'muted', q ? 'No matches.' : 'No transactions yet.'));
    return;
  }
  $('txs').replaceChildren(
    ...shown.map((t) => {
      const amount = Number(t.amount);
      const li = el('li');
      const time = when(t);
      const parts = [Number.isFinite(time) ? SHORT.format(time) : ''];
      if (t.mercuryCategory) parts.push(String(t.mercuryCategory));
      if (chosen().length > 1 && names.get(t.accountId)) parts.push(names.get(t.accountId));
      const meta = el('span', 'meta', parts.filter(Boolean).join(' · '));
      if (t.status === 'pending') meta.prepend(el('span', 'pending', 'Pending'), ' ');
      li.append(
        el('span', 'label', payee(t) || 'Transaction'),
        el('span', `amt${amount > 0 ? ' in' : ''}`, usd(amount, true)),
        meta,
      );
      return li;
    }),
  );
}

function draw() {
  if (!loaded) return;
  const picked = chosen();
  const from = startDay();
  const total = picked.reduce((s, a) => s + (Number(a.availableBalance) || 0), 0);
  const counted = txs.filter(
    (t) => when(t) >= from.getTime() && !(picked.length > 1 && t.kind === 'internalTransfer'),
  );
  const moneyIn = counted.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
  const moneyOut = counted.reduce((s, t) => s - Math.min(0, Number(t.amount) || 0), 0);
  const net = moneyIn - moneyOut;
  const burn = ((moneyOut - moneyIn) / days) * 30;
  $('who').textContent =
    picked.length === 1
      ? `Mercury · ${String(picked[0].nickname || picked[0].name)}`
      : `Mercury · ${picked.length} accounts`;
  $('total').textContent = usd(total);
  $('in').textContent = usd(moneyIn);
  $('out').textContent = usd(moneyOut);
  $('netLabel').textContent = `Net, ${days} days`;
  $('net').textContent = usd(net, true);
  $('net').classList.toggle('neg', net < 0);
  $('runway').textContent =
    burn > 0
      ? `${(total / burn).toLocaleString('en-US', { maximumFractionDigits: 1 })} mo`
      : 'Growing';
  $('runway').title = burn > 0 ? `Burn ${usd(burn)} per 30 days` : 'More money in than out';
  drawChart(counted, from);
  drawPayees(counted);
  drawList();
}

async function load() {
  const asked = `${days}|${wanted}`;
  try {
    const body = await get('/accounts', 60);
    accounts = Array.isArray(body?.accounts) ? body.accounts : [];
    const picked = chosen();
    if (picked.length === 0) {
      loaded = true;
      txs = [];
      draw();
      return say(wanted ? `No open account matches “${wanted}”` : 'No open accounts', true);
    }
    const start = iso(startDay());
    await Promise.all(
      picked.map(async (a) => {
        const have = txCache.get(a.id);
        if (have && have.days >= days && Date.now() - have.at < TX_EVERY) return;
        const page = await get(
          `/account/${encodeURIComponent(a.id)}/transactions?limit=500&order=desc&start=${start}`,
          900,
        );
        const list = Array.isArray(page?.transactions) ? page.transactions : [];
        txCache.set(a.id, { list, at: Date.now(), days });
      }),
    );
    if (asked !== `${days}|${wanted}`) return;
    txs = picked
      .flatMap((a) => txCache.get(a.id)?.list ?? [])
      .filter((t) => !SKIP.has(t.status))
      .sort((x, y) => when(y) - when(x));
    loaded = true;
    draw();
    say(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  } catch (err) {
    if (asked === `${days}|${wanted}`) say(errorText(err), true);
  }
}

function setProps(props) {
  days = String(props.days ?? '90 days') === '30 days' ? 30 : 90;
  wanted = String(props.account ?? '').trim();
}

$('search').addEventListener('input', () => {
  query = String($('search').value ?? '').trim();
  if (loaded) drawList();
});

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  load();
});
