// Shows how often a Homebrew formula or cask was installed in the last 30, 90 and 365 days, from
// formulae.brew.sh. Homebrew rebuilds analytics daily; it asks every 6 hours, cached for an hour.
const NAME = /^[a-z0-9][a-z0-9@+._-]{0,99}$/iu;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Homebrew took too long to answer';
    default:
      return err?.code
        ? `Could not reach Homebrew (${err.code})`
        : 'Could not read Homebrew’s answer';
  }
}

/** Adds up every variant (such as "wget --HEAD") of one analytics period. */
function sum(period) {
  if (!period || typeof period !== 'object') return NaN;
  return Object.values(period).reduce((a, b) => a + (Number(b) || 0), 0);
}

function number(id, value) {
  const el = document.getElementById(id);
  el.textContent = Number.isFinite(value) ? compact.format(value) : '–';
  el.title = Number.isFinite(value) ? full.format(value) : '';
}

function say(message) {
  for (const id of ['d30', 'd90', 'd365']) number(id, NaN);
  document.getElementById('label').textContent = message;
  document.getElementById('foot').textContent = '';
  document.getElementById('flag').hidden = true;
}

async function load() {
  const name = String(dash.props.name ?? '').trim();
  const cask = dash.props.kind === 'Cask';
  document.getElementById('name').textContent = name || 'Homebrew';
  if (!NAME.test(name)) return say(`Set a ${cask ? 'cask' : 'formula'} name in the settings`);
  try {
    const res = await dash.fetch(
      `https://formulae.brew.sh/api/${cask ? 'cask' : 'formula'}/${encodeURIComponent(name)}.json`,
      { cache: 3600 },
    );
    if (res.status === 404) return say(`Homebrew has no ${cask ? 'cask' : 'formula'} by that name`);
    if (!res.ok) return say(`Homebrew answered ${res.status}`);
    /** @type {any} */
    const body = await res.json();
    const install = body.analytics?.install ?? {};
    const d30 = sum(install['30d']);
    number('d30', d30);
    number('d90', sum(install['90d']));
    number('d365', sum(install['365d']));
    document.getElementById('label').textContent = Number.isFinite(d30)
      ? `installs in the last 30 days · about ${full.format(Math.round(d30 / 30))} a day`
      : 'No install counts yet';
    const version = cask ? body.version : body.versions?.stable;
    const desc = String(body.desc ?? '').trim();
    const foot = document.getElementById('foot');
    foot.textContent = [version ? String(version) : '', desc].filter(Boolean).join(' · ');
    foot.title = desc;
    const flag = document.getElementById('flag');
    flag.hidden = !(body.deprecated || body.disabled);
    flag.textContent = flag.hidden ? '' : body.disabled ? 'Disabled' : 'Deprecated';
    flag.title = String(body.disable_reason ?? body.deprecation_reason ?? '');
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
