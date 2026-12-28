// Shows your Kit subscriber count and the last 30 days of growth (new, cancelled, net),
// from two Kit V4 calls every 15 minutes.
const $ = (id) => document.getElementById(id);
const HEADERS = { 'x-kit-api-key': '{{secrets.KIT_KEY}}', accept: 'application/json' };
const number = (n) => new Intl.NumberFormat().format(n);
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${number(Math.abs(n))}`;
const isoDay = (d) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok) {
    $('note').textContent =
      `Kit answered ${String(res.status)}${res.status === 401 ? ' — check the V4 API key' : ''}.`;
    return null;
  }
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  const start = new Date(Date.now() - 29 * 86_400_000);
  try {
    const list = await get(
      'https://api.kit.com/v4/subscribers?per_page=1&include_total_count=true&slim=true',
    );
    if (!list) return;
    const growth = await get(
      `https://api.kit.com/v4/account/growth_stats?starting=${isoDay(start)}&ending=${isoDay(new Date())}`,
    );
    if (!growth) return;
    const total = Number(list.pagination?.total_count);
    const s = growth.stats ?? {};
    const fresh = Number(s.new_subscribers) || 0;
    const left = Number(s.cancellations) || 0;
    const net = Number.isFinite(Number(s.net_new_subscribers))
      ? Number(s.net_new_subscribers)
      : fresh - left;
    $('total').textContent = Number.isFinite(total)
      ? number(total)
      : number(Number(s.subscribers) || 0);
    $('new').textContent = signed(fresh);
    $('left').textContent = left ? `−${number(left)}` : '0';
    $('net').textContent = signed(net);
    const before = (Number.isFinite(total) ? total : Number(s.subscribers) || 0) - net;
    const rate = before > 0 ? (net / before) * 100 : 0;
    const growthEl = $('growth');
    growthEl.textContent =
      before > 0
        ? `${rate >= 0 ? '▲' : '▼'} ${Math.abs(rate).toFixed(1)}% in 30 days`
        : `${signed(net)} in 30 days`;
    growthEl.classList.toggle('down', net < 0);
    $('note').textContent =
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    $('note').textContent = `Couldn't reach Kit (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(900, load);
