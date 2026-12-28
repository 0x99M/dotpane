// Every 5 minutes asks Etherscan's gas oracle (with your key) for Ethereum gas prices and, once an
// hour, the ETH price. Keeps a sample of each answer in storage for a chart of the last hours, and
// works out what common actions cost in dollars at slow, standard and fast.
const API = 'https://api.etherscan.io/v2/api?chainid=1';
const KEY = '&apikey={{secrets.ETHERSCAN_KEY}}';
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3_600_000;
const KEEP = 48 * 3600;
/** Typical gas used; real transactions vary with the contract. */
const ACTIONS = [
  ['Send ETH', 21_000],
  ['Send a token', 65_000],
  ['Approve a token', 46_000],
  ['Send an NFT', 85_000],
  ['Swap on a DEX', 180_000],
  ['Mint an NFT', 150_000],
];
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let hours = 24;
let customGas = 0;
let customName = '';
let price = { usd: NaN, at: 0 };
/** @type {number[][]} [unix seconds, slow, standard, fast, base] */
let samples = [];
/** @type {number[]} */
let now = [];
let loaded = false;

function gwei(v) {
  if (!Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  if (v >= 100) return Math.round(v).toLocaleString('en-US');
  if (v >= 10) return v.toFixed(1);
  if (v >= 1) return v.toFixed(2);
  return v.toPrecision(3);
}

function usd(v) {
  if (!Number.isFinite(v)) return '–';
  if (v < 0.01) return '<$0.01';
  return v.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: v >= 100 ? 0 : 2,
  });
}

const clock = (unix) =>
  new Date(unix * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs, text) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Etherscan API key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Etherscan took too long — trying again soon';
  return `Etherscan call failed (${code})`;
}

/** Etherscan answers 200 with status "0" and a reason in `result` on errors. */
async function call(query, cache) {
  const res = await dash.fetch(`${API}&${query}${KEY}`, { cache });
  if (!res.ok) throw Object.assign(new Error(`Etherscan answered ${res.status}`), { shown: true });
  /** @type {any} */
  const body = await res.json();
  if (body?.status === '1' && typeof body.result === 'object' && body.result !== null)
    return body.result;
  const why = typeof body?.result === 'string' ? body.result : String(body?.message ?? 'error');
  throw Object.assign(new Error(`Etherscan: ${why.slice(0, 120)}`), { shown: true });
}

function drawCosts() {
  const [, slow, standard, fast] = now;
  const rows = customGas > 0 ? [...ACTIONS, [customName || 'My action', customGas]] : ACTIONS;
  $('costs').replaceChildren(
    ...rows.map(([name, gas]) => {
      const tr = el('tr');
      const head = el('td', '', String(name));
      head.title = `${String(name)}: about ${Number(gas).toLocaleString('en-US')} gas`;
      tr.append(head);
      for (const [g, cls] of [
        [slow, ''],
        [standard, 'std'],
        [fast, ''],
      ]) {
        const eth = (Number(gas) * Number(g)) / 1e9;
        const td = el('td', String(cls), usd(eth * price.usd));
        td.title = Number.isFinite(eth) ? `${eth.toPrecision(3)} ETH` : '';
        tr.append(td);
      }
      return tr;
    }),
  );
}

function drawChart() {
  const chart = $('chart');
  const box = $('plot').getBoundingClientRect();
  const W = Math.max(200, Math.round(box.width) || 400);
  const H = Math.max(70, Math.round(box.height) || 150);
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const end = Date.now() / 1000;
  const start = end - hours * 3600;
  const shown = samples.filter((s) => s[0] >= start && Number.isFinite(s[2]));
  if (shown.length < 2) {
    chart.replaceChildren(
      svg('text', { x: 8, y: 20, class: 'axis' }, 'The chart fills in while the pane is open'),
    );
    $('range').textContent = '';
    $('cheapest').textContent = '';
    return;
  }
  const values = shown.flatMap((s) => [s[2], s[4]]).filter(Number.isFinite);
  const hi = Math.max(...values) * 1.1 || 1;
  const L = 34;
  const B = 16;
  const x = (t) => L + ((t - start) / (end - start)) * (W - L - 6);
  const y = (v) => 4 + (1 - v / hi) * (H - B - 8);
  const parts = [];
  for (const f of [0, 0.5, 1]) {
    const v = hi * f;
    parts.push(svg('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }));
    parts.push(
      svg('text', { class: 'axis', x: L - 4, y: y(v) + 3, 'text-anchor': 'end' }, gwei(v)),
    );
  }
  const ticks = hours <= 6 ? 1 : hours <= 24 ? 6 : 12;
  for (let t = Math.ceil(start / (ticks * 3600)) * ticks * 3600; t < end - 1800; t += ticks * 3600)
    parts.push(
      svg('text', { class: 'axis', x: x(t), y: H - 3, 'text-anchor': 'middle' }, clock(t)),
    );
  const line = (i) =>
    shown
      .filter((s) => Number.isFinite(s[i]))
      .map((s, k) => `${k ? 'L' : 'M'}${x(s[0]).toFixed(1)},${y(s[i]).toFixed(1)}`)
      .join('');
  const std = line(2);
  parts.push(
    svg('path', {
      class: 'area',
      d: `${std}L${x(shown.at(-1)?.[0] ?? end).toFixed(1)},${y(0)}L${x(shown[0][0]).toFixed(1)},${y(0)}Z`,
    }),
  );
  parts.push(svg('path', { class: 'line-base', d: line(4) }));
  parts.push(svg('path', { class: 'line', d: std }));
  const last = shown.at(-1) ?? shown[0];
  parts.push(svg('circle', { class: 'dot', cx: x(last[0]), cy: y(last[2]), r: 4 }));
  chart.replaceChildren(...parts);
  const low = shown.reduce((a, b) => (b[2] < a[2] ? b : a));
  const high = shown.reduce((a, b) => (b[2] > a[2] ? b : a));
  chart.setAttribute(
    'aria-label',
    `Standard gas price over the last ${hours} hours, from ${gwei(low[2])} to ${gwei(high[2])} gwei`,
  );
  $('range').textContent = `${gwei(low[2])}–${gwei(high[2])} gwei`;
  const transfer = (21_000 * low[2] * price.usd) / 1e9;
  $('cheapest').textContent =
    `Cheapest seen: ${gwei(low[2])} gwei at ${clock(low[0])}` +
    (Number.isFinite(transfer) ? ` (send ETH ${usd(transfer)})` : '') +
    ` · ${shown.length} samples, taken while the pane is open`;
}

async function load() {
  try {
    if (!loaded) {
      const kept = await dash.storage.get('samples');
      if (Array.isArray(kept))
        samples = kept.filter(
          (s) => Array.isArray(s) && s.length === 5 && s.every(Number.isFinite),
        );
      loaded = true;
    }
    const needPrice = Date.now() - price.at > HOUR;
    const [r, p] = await Promise.all([
      call('module=gastracker&action=gasoracle', 60),
      needPrice ? call('module=stats&action=ethprice', 600) : Promise.resolve(null),
    ]);
    if (p) price = { usd: Number(p.ethusd), at: Date.now() };
    const t = Math.round(Date.now() / 1000);
    now = [
      t,
      Number(r.SafeGasPrice),
      Number(r.ProposeGasPrice),
      Number(r.FastGasPrice),
      Number(r.suggestBaseFee),
    ];
    $('slow').textContent = gwei(now[1]);
    $('standard').textContent = gwei(now[2]);
    $('fast').textContent = gwei(now[3]);
    $('base').textContent = `Base fee ${gwei(now[4])} gwei`;
    const ratios = String(r.gasUsedRatio ?? '')
      .split(',')
      .map(Number)
      .filter((n) => Number.isFinite(n) && n >= 0);
    const full = ratios.length ? (ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100 : NaN;
    $('full').textContent = Number.isFinite(full)
      ? `Blocks ${Math.round(full)} % full · fee ${full > 50 ? 'rising' : full < 50 ? 'easing' : 'steady'}`
      : '';
    const block = Number(r.LastBlock);
    $('block').textContent = Number.isFinite(block)
      ? `Block #${block.toLocaleString('en-US')}`
      : '';
    $('price').textContent = Number.isFinite(price.usd) ? `ETH ${usd(price.usd)}` : '';
    if (now.every(Number.isFinite) && t - (samples.at(-1)?.[0] ?? 0) >= 240) {
      samples = [...samples.filter((s) => s[0] > t - KEEP), now];
      await dash.storage.set('samples', samples);
    }
    drawCosts();
    drawChart();
    say(`Updated ${clock(t)} · Etherscan gas oracle · costs use typical gas amounts`);
  } catch (err) {
    say(err.code ? dashText(err.code) : err.shown ? err.message : 'Could not read Etherscan', true);
  }
}

function setProps(props) {
  hours = Number.parseInt(String(props.hours ?? '24'), 10) || 24;
  const gas = Number(props.customGas ?? 0);
  customGas = Number.isFinite(gas) && gas > 0 ? Math.min(30_000_000, Math.round(gas)) : 0;
  customName = String(props.customName ?? '')
    .trim()
    .slice(0, 40);
}

setProps(dash.props);
dash.onResize(() => drawChart());
dash.refresh(300, load);
dash.onProps((props) => {
  setProps(props);
  if (now.length) {
    drawCosts();
    drawChart();
  }
});
