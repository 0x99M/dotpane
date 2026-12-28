// US debt to the penny from the Treasury's keyless Fiscal Data API, asked hourly: the latest
// total, its change since the previous report and in a year, who holds it, and the average
// interest rate on marketable debt.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service';
const DAY = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const MONTH = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const date = (s) => new Date(`${s}T00:00:00Z`);
const num = (s) => (typeof s === 'string' && s.trim() !== '' ? Number(s) : NaN);

/** $40.61 trillion, $24.4 billion, $512 million. */
function big(v) {
  if (!Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  const [div, word] =
    abs >= 1e12 ? [1e12, 'trillion'] : abs >= 1e9 ? [1e9, 'billion'] : [1e6, 'million'];
  const digits = abs / div >= 100 ? 0 : abs / div >= 10 ? 1 : 2;
  return `$${(abs / div).toFixed(digits)} ${word}`;
}

function change(el, v) {
  el.className = v > 0 ? 'up' : v < 0 ? 'down' : '';
  el.textContent = Number.isFinite(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${big(v)}` : '–';
}

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (!res.ok) throw Object.assign(new Error('Fiscal Data'), { status: res.status });
  return res.json();
}

function errorText(err) {
  if (err.status) return `Fiscal Data answered ${err.status} — trying again within the hour`;
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Fiscal Data took too long — trying again soon';
  return err.code ? `Fiscal Data call failed (${err.code})` : 'Could not read the debt';
}

async function loadDebt() {
  const body = await get(
    `/v2/accounting/od/debt_to_penny?fields=record_date,tot_pub_debt_out_amt,debt_held_public_amt,intragov_hold_amt&filter=record_date:gte:${isoDaysAgo(400)}&sort=-record_date&page%5Bsize%5D=300`,
  );
  /** @type {{ record_date: string, tot_pub_debt_out_amt: string, debt_held_public_amt: string, intragov_hold_amt: string }[]} */
  const rows = (Array.isArray(body?.data) ? body.data : []).filter((r) =>
    Number.isFinite(num(r.tot_pub_debt_out_amt)),
  );
  const latest = rows[0];
  if (!latest) throw new Error('no rows');
  const total = num(latest.tot_pub_debt_out_amt);
  $('date').textContent = DAY.format(date(latest.record_date));
  $('total').textContent = big(total);
  $('exact').textContent =
    `$${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const prev = rows[1];
  change($('day'), prev ? total - num(prev.tot_pub_debt_out_amt) : NaN);
  if (prev) $('day').title = `Since ${DAY.format(date(prev.record_date))}`;
  const target = date(latest.record_date).getTime() - 365 * 86_400_000;
  let yearAgo = null;
  for (const r of rows)
    if (
      !yearAgo ||
      Math.abs(date(r.record_date).getTime() - target) <
        Math.abs(date(yearAgo.record_date).getTime() - target)
    )
      yearAgo = r;
  const span = yearAgo
    ? (date(latest.record_date).getTime() - date(yearAgo.record_date).getTime()) / 86_400_000
    : 0;
  change($('year'), span > 300 ? total - num(yearAgo.tot_pub_debt_out_amt) : NaN);
  const pub = num(latest.debt_held_public_amt);
  const gov = num(latest.intragov_hold_amt);
  if (Number.isFinite(pub) && Number.isFinite(gov) && total > 0) {
    const share = (pub / total) * 100;
    $('public').style.width = `${share.toFixed(1)}%`;
    $('publicText').textContent = `Public ${share.toFixed(1)}% · ${big(pub)}`;
    $('govText').textContent = `Intragov ${(100 - share).toFixed(1)}% · ${big(gov)}`;
    $('bar').setAttribute(
      'aria-label',
      `Held by the public ${share.toFixed(1)}%, intragovernmental ${(100 - share).toFixed(1)}%`,
    );
  }
}

async function loadRate() {
  const body = await get(
    '/v2/accounting/od/avg_interest_rates?fields=record_date,security_desc,avg_interest_rate_amt&filter=security_desc:eq:Total%20Marketable&sort=-record_date&page%5Bsize%5D=13',
  );
  const rows = Array.isArray(body?.data) ? body.data : [];
  const [now, before] = rows;
  const rate = num(now?.avg_interest_rate_amt);
  if (!Number.isFinite(rate)) return;
  const was = num(before?.avg_interest_rate_amt);
  const move = Number.isFinite(was) ? rate - was : NaN;
  const moveText = Number.isFinite(move)
    ? ` (${move >= 0 ? '+' : '−'}${Math.abs(move).toFixed(3)} pt)`
    : '';
  $('rate').textContent =
    `Avg. rate on marketable debt: ${rate.toFixed(3)}% in ${MONTH.format(date(now.record_date))}${moveText}`;
  $('rate').title =
    'Average interest rate on all marketable Treasury securities; change since the month before';
}

async function load() {
  const [debt, rate] = await Promise.allSettled([loadDebt(), loadRate()]);
  if (debt.status === 'rejected') {
    $('rate').textContent = errorText(debt.reason);
    $('rate').classList.add('error');
  } else if (rate.status === 'rejected' && $('rate').textContent === '') {
    $('rate').textContent = 'The average interest rate could not be read';
  } else {
    $('rate').classList.remove('error');
  }
}

dash.refresh(3600, load);
