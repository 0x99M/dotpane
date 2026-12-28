// Shows a Ruby gem's downloads from the RubyGems.org API: all time, for the latest version, and
// how long ago that version came out. Asks once an hour, cached for an hour; no key needed.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/u;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'RubyGems.org took too long to answer';
    default:
      return err?.code
        ? `Could not reach RubyGems.org (${String(err.code)})`
        : 'Could not read RubyGems.org’s answer';
  }
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (!Number.isFinite(days)) return '–';
  if (days < 1) return 'today';
  if (days < 60) return `${String(days)} d ago`;
  if (days < 730) return `${String(Math.round(days / 30.4))} mo ago`;
  return `${String(Math.round(days / 365))} y ago`;
}

function show(id, value) {
  const el = document.getElementById(id);
  const n = Number(value);
  el.textContent = Number.isFinite(n) ? compact.format(n) : '–';
  el.title = Number.isFinite(n) ? full.format(n) : '';
}

function say(message) {
  show('total', NaN);
  show('latest', NaN);
  document.getElementById('released').textContent = '–';
  document.getElementById('version').textContent = '';
  document.getElementById('total-label').textContent = message;
  document.getElementById('info').replaceChildren();
}

async function load() {
  const gem = String(dash.props.gem ?? '').trim();
  document.getElementById('name').textContent = gem || 'RubyGems';
  if (!NAME.test(gem)) return say('Set a gem name in the pane settings');
  try {
    const res = await dash.fetch(
      `https://rubygems.org/api/v1/gems/${encodeURIComponent(gem)}.json`,
      {
        cache: 3600,
      },
    );
    if (res.status === 404) return say('RubyGems.org has no gem by that name');
    if (res.status === 429) return say('RubyGems.org is busy — trying again later');
    if (!res.ok) return say(`RubyGems.org answered ${String(res.status)}`);
    /** @type {any} */
    const body = await res.json();
    show('total', body?.downloads);
    show('latest', body?.version_downloads);
    document.getElementById('total-label').textContent = 'downloads in total';
    document.getElementById('version').textContent = body?.version
      ? `v${String(body.version)}`
      : '';
    document.getElementById('released').textContent = ago(Date.parse(body?.version_created_at));
    const info = document.getElementById('info');
    const parts = [];
    if (typeof body?.info === 'string') parts.push(body.info.trim());
    if (Array.isArray(body?.licenses) && body.licenses.length > 0)
      parts.push(body.licenses.map(String).join(', '));
    const text = parts.join(' · ');
    const url = String(body?.project_uri ?? '');
    if (url.startsWith('https://rubygems.org/')) {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = text || 'Open on RubyGems.org';
      info.replaceChildren(a);
    } else info.textContent = text;
    info.title = text;
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(3600, load);
dash.onProps(load);
