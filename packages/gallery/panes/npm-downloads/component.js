// Shows an npm package's downloads in the last 7 days, the change on the 7 days before, and a
// bar per day for 30 days, from npm's public download counts API, every hour.
const week = document.getElementById('week');
const change = document.getElementById('change');
const bars = document.getElementById('bars');
const SVG = 'http://www.w3.org/2000/svg';
const NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/iu;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'npm took too long to answer';
    default:
      return err?.code ? `Could not reach npm (${err.code})` : 'Could not read npm’s answer';
  }
}

function say(message) {
  week.textContent = '–';
  change.textContent = message;
  bars.replaceChildren();
  document.getElementById('range').textContent = '';
}

async function load() {
  const name = String(dash.props.package ?? '').trim();
  document.getElementById('name').textContent = name || 'npm';
  if (!NAME.test(name)) return say('Set an npm package name in the pane settings');
  try {
    const res = await dash.fetch(`https://api.npmjs.org/downloads/range/last-month/${name}`, {
      cache: 3600,
    });
    if (res.status === 404) return say('npm has no package by that name');
    if (!res.ok) return say(`npm answered ${res.status}`);
    /** @type {{ start: string, end: string, package: string, downloads: { day: string, downloads: number }[] }} */
    const data = await res.json();
    const days = (data.downloads ?? []).map((d) => Number(d.downloads) || 0);
    if (days.length < 14) return say('Not enough download data yet');
    const last = days.slice(-7).reduce((a, b) => a + b, 0);
    const before = days.slice(-14, -7).reduce((a, b) => a + b, 0);
    week.textContent = compact.format(last);
    week.title = full.format(last);
    change.replaceChildren();
    if (before > 0) {
      const pct = Math.round(((last - before) / before) * 1000) / 10;
      const span = document.createElement('span');
      span.className = pct >= 0 ? 'up' : 'down';
      span.textContent = `${pct >= 0 ? '+' : ''}${pct}%`;
      change.append(span, ' on the week before');
    } else change.textContent = 'downloads in the last 7 days';

    const high = Math.max(...days, 1);
    const width = 300 / days.length;
    bars.replaceChildren(
      ...days.map((v, i) => {
        const rect = document.createElementNS(SVG, 'rect');
        const h = Math.max((v / high) * 58, v > 0 ? 1 : 0.5);
        rect.setAttribute('x', (i * width + 0.6).toFixed(2));
        rect.setAttribute('y', (60 - h).toFixed(2));
        rect.setAttribute('width', Math.max(width - 1.2, 0.5).toFixed(2));
        rect.setAttribute('height', h.toFixed(2));
        if (i === days.length - 1) rect.setAttribute('class', 'last');
        else if (i >= days.length - 7) rect.setAttribute('class', 'week');
        return rect;
      }),
    );
    bars.setAttribute(
      'aria-label',
      `Downloads per day, ${data.start} to ${data.end}: from ${full.format(days[0])} to ${full.format(days[days.length - 1])}`,
    );
    const end = new Date(`${data.end}T00:00:00Z`);
    document.getElementById('range').textContent = Number.isFinite(end.getTime())
      ? `30 days to ${dateFormat.format(end)}`
      : '';
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(3600, load);
dash.onProps(load);
