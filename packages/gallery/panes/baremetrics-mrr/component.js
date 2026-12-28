// Shows your Baremetrics MRR every 30 minutes with its change over 30 days, a 30-day sparkline,
// active customers, user churn and ARPU. Baremetrics reports money in cents.
const $ = (id) => document.getElementById(id);
const note = $('note');
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;

class Answer extends Error {}

function money(cents, compact = false) {
  const currency = String(dash.props.currency || 'USD')
    .trim()
    .toUpperCase();
  const value = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: compact && Math.abs(value) >= 100_000 ? 'compact' : 'standard',
      maximumFractionDigits: compact ? (Math.abs(value) >= 100_000 ? 1 : 0) : 2,
    }).format(value);
  } catch {
    return `${new Intl.NumberFormat().format(Math.round(value))} ${currency}`;
  }
}

const day = (t) => new Date(t).toISOString().slice(0, 10);

function spark(values) {
  const svg = $('spark');
  if (values.length < 2) {
    svg.replaceChildren();
    return;
  }
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map(
    (v, i) =>
      `${((i / (values.length - 1)) * 100).toFixed(2)},${(28 - ((v - lo) / span) * 26).toFixed(2)}`,
  );
  const area = /** @type {SVGPolygonElement} */ (document.createElementNS(SVG, 'polygon'));
  area.setAttribute('points', `0,30 ${pts.join(' ')} 100,30`);
  const line = /** @type {SVGPolylineElement} */ (document.createElementNS(SVG, 'polyline'));
  line.setAttribute('points', pts.join(' '));
  svg.replaceChildren(area, line);
}

async function load() {
  try {
    const res = await dash.fetch(
      `https://api.baremetrics.com/v1/metrics?start_date=${day(Date.now() - 30 * DAY)}&end_date=${day(Date.now())}`,
      { headers: { authorization: 'Bearer {{secrets.BAREMETRICS_KEY}}' }, cache: 900 },
    );
    if (!res.ok)
      throw new Answer(
        `Baremetrics answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    const days = (Array.isArray(body?.metrics) ? body.metrics : [])
      .filter((m) => m && Number.isFinite(Number(m.mrr)))
      .sort((a, b) => String(a.human_date).localeCompare(String(b.human_date)));
    const last = days.at(-1);
    if (!last) {
      $('mrr').textContent = '–';
      note.textContent = 'No metrics yet — is a data source connected in Baremetrics?';
      return;
    }
    const first = days[0];
    $('mrr').textContent = money(last.mrr);
    const change = $('change');
    if (Number(first.mrr) > 0) {
      const pct = ((Number(last.mrr) - Number(first.mrr)) / Number(first.mrr)) * 100;
      change.textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% in 30 days`;
      change.className = `change ${pct >= 0 ? 'up' : 'down'}`;
    } else {
      change.textContent = '';
      change.className = 'change';
    }
    spark(days.map((m) => Number(m.mrr)));
    $('customers').textContent = new Intl.NumberFormat().format(Number(last.active_customers) || 0);
    $('churn').textContent = `${((Number(last.user_churn) || 0) / 100).toFixed(2)}%`;
    $('arpu').textContent = money(last.arpu);
    note.textContent = `ARR ${money(last.arr, true)} · data for ${String(last.human_date)}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Baremetrics (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(1800, load);
dash.onProps(() => void load());
