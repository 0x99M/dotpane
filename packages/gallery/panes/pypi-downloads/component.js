// Shows a PyPI package's downloads in the last day, week and month from pypistats.org. The
// data changes once a day and the service is free, so it asks every 12 hours, cached for 1 hour.
const NAME = /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/iu;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'PyPI Stats took too long to answer';
    default:
      return err?.code
        ? `Could not reach PyPI Stats (${err.code})`
        : 'Could not read PyPI Stats’ answer';
  }
}

function show(id, value) {
  const el = document.getElementById(id);
  const n = Number(value);
  el.textContent = Number.isFinite(n) ? compact.format(n) : '–';
  el.title = Number.isFinite(n) ? full.format(n) : '';
}

function say(message) {
  for (const id of ['week', 'day', 'month']) show(id, NaN);
  document.getElementById('week-label').textContent = message;
}

async function load() {
  const raw = String(dash.props.package ?? '').trim();
  document.getElementById('name').textContent = raw || 'PyPI';
  if (!NAME.test(raw)) return say('Set a PyPI package name in the pane settings');
  // PEP 503: names compare lower-case, with runs of -, _ and . as one -.
  const name = raw.toLowerCase().replace(/[-_.]+/gu, '-');
  try {
    const res = await dash.fetch(`https://pypistats.org/api/packages/${name}/recent`, {
      cache: 3600,
    });
    if (res.status === 404) return say('PyPI Stats has no package by that name');
    if (res.status === 429) return say('PyPI Stats is busy — trying again later');
    if (!res.ok) return say(`PyPI Stats answered ${res.status}`);
    /** @type {{ data: { last_day: number, last_week: number, last_month: number }, package: string }} */
    const body = await res.json();
    show('week', body.data?.last_week);
    show('day', body.data?.last_day);
    show('month', body.data?.last_month);
    document.getElementById('week-label').textContent = 'downloads last week';
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(43_200, load);
dash.onProps(load);
