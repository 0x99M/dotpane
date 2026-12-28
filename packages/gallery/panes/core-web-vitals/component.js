// Shows a site's or page's Core Web Vitals from real Chrome users (LCP, INP, CLS at the 75th
// percentile over 28 days) via the Chrome UX Report API and the user's key. Google updates daily.
const API = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';
const DEVICES = { Phones: 'PHONE', Desktops: 'DESKTOP' };
const VITALS = [
  { key: 'largest_contentful_paint', name: 'LCP', good: 2500, poor: 4000, unit: 'ms' },
  { key: 'interaction_to_next_paint', name: 'INP', good: 200, poor: 500, unit: 'ms' },
  { key: 'cumulative_layout_shift', name: 'CLS', good: 0.1, poor: 0.25, unit: '' },
];
const RATING = { good: 'Good', ni: 'Needs improvement', poor: 'Poor' };
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add your Google API key in the pane settings';
    case 'PROXY_TIMEOUT':
      return 'The Chrome UX Report took too long to answer';
    default:
      return err?.code
        ? `Could not reach the Chrome UX Report (${err.code})`
        : 'Could not read the Chrome UX Report’s answer';
  }
}

function show(vital, v) {
  if (!Number.isFinite(v)) return '–';
  if (!vital.unit) return v.toFixed(2);
  return v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;
}

function rate(vital, v) {
  if (!Number.isFinite(v)) return '';
  return v <= vital.good ? 'good' : v <= vital.poor ? 'ni' : 'poor';
}

function say(message, kind = '') {
  const verdict = document.getElementById('verdict');
  verdict.textContent = message;
  verdict.className = `verdict ${kind}`;
  document.getElementById('tiles').replaceChildren();
  document.getElementById('foot').textContent = '';
}

function tile(vital, metric) {
  const p75 = Number(metric?.percentiles?.p75);
  const r = rate(vital, p75);
  const div = document.createElement('div');
  div.className = `tile ${r}`;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = vital.name;
  const value = document.createElement('span');
  value.className = 'value';
  value.textContent = show(vital, p75);
  const rating = document.createElement('span');
  rating.className = 'rating';
  rating.textContent = r ? RATING[r] : 'Not enough data';
  const bar = document.createElement('span');
  bar.className = 'bar';
  const shares = (metric?.histogram ?? []).map((b) => Number(b.density) || 0);
  for (const [i, kind] of ['good', 'ni', 'poor'].entries()) {
    const seg = document.createElement('span');
    seg.className = `seg-${kind}`;
    seg.style.width = `${((shares[i] ?? 0) * 100).toFixed(1)}%`;
    bar.append(seg);
  }
  bar.setAttribute('role', 'img');
  bar.setAttribute(
    'aria-label',
    shares.length >= 3
      ? `${vital.name}: ${Math.round(shares[0] * 100)}% good, ${Math.round(shares[1] * 100)}% needs improvement, ${Math.round(shares[2] * 100)}% poor`
      : `${vital.name}: no distribution`,
  );
  div.title = shares.length >= 3 ? bar.getAttribute('aria-label') : '';
  div.append(name, value, rating, bar);
  return { div, r };
}

async function load() {
  const raw = String(dash.props.target ?? '').trim();
  const device = String(dash.props.device ?? 'Phones');
  document.getElementById('device').textContent = device;
  let target;
  try {
    target = new URL(/^https?:\/\//iu.test(raw) ? raw : `https://${raw}`);
  } catch {
    target = null;
  }
  if (!raw || !target || !/^https?:$/u.test(target.protocol)) {
    document.getElementById('site').textContent = 'Core Web Vitals';
    return say('Set a site address in the pane settings');
  }
  const page = dash.props.scope === 'This page only';
  document.getElementById('site').textContent = page
    ? `${target.host}${target.pathname}`
    : target.host;
  const request = {
    [page ? 'url' : 'origin']: page ? target.href : target.origin,
    metrics: [
      ...VITALS.map((v) => v.key),
      'first_contentful_paint',
      'experimental_time_to_first_byte',
    ],
  };
  if (DEVICES[device]) request.formFactor = DEVICES[device];
  try {
    const res = await dash.fetch(API, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': '{{secrets.CRUX_API_KEY}}',
      },
      body: JSON.stringify(request),
    });
    if (res.status === 404)
      return say(`Chrome has too little data for this ${page ? 'page' : 'site'} yet`);
    if (res.status === 400 || res.status === 403)
      return say(
        `Google answered ${res.status} — check the API key and that the Chrome UX Report API is on`,
      );
    if (res.status === 429)
      return say('Google’s per-minute limit was reached — trying again later');
    if (!res.ok) return say(`Google answered ${res.status}`);
    /** @type {{ record?: { metrics?: Record<string, { histogram?: { density: number }[], percentiles?: { p75: number | string } }>, collectionPeriod?: { lastDate?: { year: number, month: number, day: number } } } }} */
    const body = await res.json();
    const metrics = body.record?.metrics ?? {};
    const tiles = VITALS.map((v) => tile(v, metrics[v.key]));
    document.getElementById('tiles').replaceChildren(...tiles.map((t) => t.div));
    const verdict = document.getElementById('verdict');
    const lcpCls = [tiles[0].r, tiles[2].r];
    if (lcpCls.includes('')) {
      verdict.textContent = 'Not enough data for a verdict';
      verdict.className = 'verdict';
    } else {
      const pass = tiles.every((t) => t.r === 'good' || t.r === '');
      verdict.textContent = pass ? 'Passes Core Web Vitals' : 'Does not pass Core Web Vitals';
      verdict.className = `verdict ${pass ? 'pass' : 'fail'}`;
    }
    const last = body.record?.collectionPeriod?.lastDate;
    const extra = [];
    if (last) extra.push(`28 days to ${day.format(Date.UTC(last.year, last.month - 1, last.day))}`);
    const fcp = Number(metrics.first_contentful_paint?.percentiles?.p75);
    const ttfb = Number(metrics.experimental_time_to_first_byte?.percentiles?.p75);
    if (Number.isFinite(fcp)) extra.push(`FCP ${show({ unit: 'ms' }, fcp)}`);
    if (Number.isFinite(ttfb)) extra.push(`TTFB ${show({ unit: 'ms' }, ttfb)}`);
    document.getElementById('foot').textContent = extra.join(' · ');
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
