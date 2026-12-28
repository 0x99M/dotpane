// Shows a Dart or Flutter package from pub.dev's public API: downloads over 30 days, likes, pub
// points and the latest version with its age. Two calls an hour, each cached for an hour.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const NAME = /^[a-z][a-z0-9_]*$/u;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'pub.dev took too long to answer';
    default:
      return err?.code
        ? `Could not reach pub.dev (${String(err.code)})`
        : 'Could not read pub.dev’s answer';
  }
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  if (days < 60) return `${String(days)} d ago`;
  if (days < 730) return `${String(Math.round(days / 30.4))} mo ago`;
  return `${String(Math.round(days / 365))} y ago`;
}

function show(id, value, text) {
  const el = document.getElementById(id);
  const n = Number(value);
  el.textContent = Number.isFinite(n) && value !== null ? (text ?? compact.format(n)) : '–';
  el.title = Number.isFinite(n) && value !== null ? full.format(n) : '';
}

function say(message) {
  for (const id of ['downloads', 'likes', 'points']) show(id, NaN);
  document.getElementById('version').textContent = '';
  document.getElementById('downloads-label').textContent = message;
  document.getElementById('info').textContent = '';
}

async function load() {
  const name = String(dash.props.package ?? '')
    .trim()
    .toLowerCase();
  document.getElementById('name').textContent = name || 'pub.dev';
  if (!NAME.test(name)) return say('Set a pub.dev package name in the pane settings');
  try {
    const [scoreRes, pkgRes] = await Promise.all([
      dash.fetch(`https://pub.dev/api/packages/${name}/score`, { cache: 3600 }),
      dash.fetch(`https://pub.dev/api/packages/${name}`, { cache: 3600 }),
    ]);
    if (scoreRes.status === 404 || pkgRes.status === 404)
      return say('pub.dev has no package by that name');
    if (!scoreRes.ok || !pkgRes.ok)
      return say(`pub.dev answered ${String(scoreRes.ok ? pkgRes.status : scoreRes.status)}`);
    /** @type {any} */
    const score = await scoreRes.json();
    /** @type {any} */
    const pkg = await pkgRes.json();
    show('downloads', score?.downloadCount30Days);
    show('likes', score?.likeCount);
    const points = Number(score?.grantedPoints);
    const max = Number(score?.maxPoints);
    show(
      'points',
      score?.grantedPoints,
      Number.isFinite(max) && max > 0 ? `${String(points)}/${String(max)}` : String(points),
    );
    document.getElementById('downloads-label').textContent = 'downloads in the last 30 days';
    const latest = pkg?.latest ?? {};
    document.getElementById('version').textContent = latest.version
      ? `v${String(latest.version)}`
      : '';
    const tags = Array.isArray(score?.tags) ? score.tags.map(String) : [];
    const publisher = tags.find((t) => t.startsWith('publisher:'))?.slice(10);
    const info = document.getElementById('info');
    const parts = [
      ago(Date.parse(latest.published)) && `Published ${ago(Date.parse(latest.published))}`,
      publisher ? `by ${publisher}` : '',
      tags.includes('sdk:flutter') && !tags.includes('sdk:dart') ? 'Flutter' : '',
    ].filter(Boolean);
    const description = String(latest.pubspec?.description ?? '').trim();
    const text = [parts.join(' '), description].filter(Boolean).join(' · ');
    const a = document.createElement('a');
    a.href = `https://pub.dev/packages/${name}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text || 'Open on pub.dev';
    info.replaceChildren(a);
    info.title = text;
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(3600, load);
dash.onProps(load);
