// Shows how often jsDelivr served an npm package or GitHub repo in a period, with the change on the
// period before and a daily sparkline. jsDelivr updates daily; it asks every 6 hours, cached 1 hour.
const NPM = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/iu;
const GH = /^[a-z0-9-]+\/[a-z0-9._-]+$/iu;
const SVG = 'http://www.w3.org/2000/svg';
const PERIODS = { 'Last week': 'week', 'Last month': 'month', 'Last year': 'year' };
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'jsDelivr took too long to answer';
    default:
      return err?.code
        ? `Could not reach jsDelivr (${err.code})`
        : 'Could not read jsDelivr’s answer';
  }
}

function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = Number(n) || 0;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function spark(values) {
  const svg = document.getElementById('spark');
  svg.replaceChildren();
  if (values.length < 2) return;
  const high = Math.max(...values, 1);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 29 - (v / high) * 27]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = document.createElementNS(SVG, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', `${line} L100 30 L0 30 Z`);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('class', 'line');
  path.setAttribute('d', line);
  svg.append(area, path);
  svg.setAttribute(
    'aria-label',
    `Hits per day, from ${full.format(values[0])} to ${full.format(values.at(-1))}`,
  );
}

function say(message) {
  document.getElementById('hits').textContent = '–';
  document.getElementById('label').textContent = message;
  document.getElementById('rank').textContent = '–';
  document.getElementById('bandwidth').textContent = '–';
  spark([]);
}

async function load() {
  const name = String(dash.props.package ?? '').trim();
  const gh = dash.props.source === 'GitHub';
  const periodLabel = String(dash.props.period ?? 'Last month');
  const period = PERIODS[periodLabel] ?? 'month';
  document.getElementById('name').textContent = name ? `${name} on jsDelivr` : 'jsDelivr';
  if (!(gh ? GH : NPM).test(name))
    return say(
      gh ? 'Set owner/repo in the pane settings' : 'Set an npm package name in the settings',
    );
  try {
    const res = await dash.fetch(
      `https://data.jsdelivr.com/v1/stats/packages/${gh ? 'gh' : 'npm'}/${name}?period=${period}`,
      { cache: 3600 },
    );
    if (res.status === 404) return say('jsDelivr has no package by that name');
    if (res.status === 429) return say('jsDelivr is busy — trying again later');
    if (!res.ok) return say(`jsDelivr answered ${res.status}`);
    /** @type {{ hits?: { total: number, rank: number | null, typeRank: number | null, dates: Record<string, number>, prev?: { total: number } }, bandwidth?: { total: number } }} */
    const body = await res.json();
    const hits = body.hits;
    const total = Number(hits?.total);
    if (!Number.isFinite(total) || total === 0)
      return say(`No hits in the ${periodLabel.toLowerCase()}`);
    const big = document.getElementById('hits');
    big.textContent = compact.format(total);
    big.title = full.format(total);
    const label = document.getElementById('label');
    label.replaceChildren(`hits in the ${periodLabel.toLowerCase()}`);
    const prev = Number(hits.prev?.total);
    if (prev > 0) {
      const pct = Math.round(((total - prev) / prev) * 100);
      const span = document.createElement('span');
      span.className = pct >= 0 ? 'up' : 'down';
      span.textContent = `${pct >= 0 ? '+' : ''}${pct}%`;
      label.append(' · ', span);
    }
    const rank = document.getElementById('rank');
    rank.textContent = hits.rank ? `#${full.format(hits.rank)}` : '–';
    rank.title = hits.typeRank
      ? `#${full.format(hits.typeRank)} among ${gh ? 'GitHub repos' : 'npm packages'}`
      : '';
    document.getElementById('bandwidth').textContent = bytes(body.bandwidth?.total);
    const days = Object.entries(hits.dates ?? {})
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([, v]) => Number(v) || 0);
    spark(days);
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
