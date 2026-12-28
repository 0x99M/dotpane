// Asks alternative.me once an hour (keyless, cached an hour) for today's Crypto Fear & Greed
// Index and marks it on a scale from extreme fear to extreme greed, crediting the source.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => document.getElementById(id);

function until(seconds) {
  if (seconds <= 0) return 'Next update due soon';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `Next update in ${h > 0 ? `${h} h ` : ''}${m} min`;
}

async function load() {
  try {
    const res = await dash.fetch('https://api.alternative.me/fng/?limit=1', { cache: 3600 });
    if (!res.ok)
      throw Object.assign(new Error(`alternative.me answered ${res.status}`), {
        status: res.status,
      });
    /** @type {{ data: { value: string, value_classification: string, timestamp: string }[] }} */
    const body = await res.json();
    const today = body.data?.[0];
    const value = Number(today?.value);
    if (!Number.isFinite(value)) throw new Error('no index in the answer');
    $('value').textContent = String(value);
    $('label').textContent = String(today.value_classification ?? '');
    $('marker').style.left = `${Math.min(Math.max(value, 0), 100)}%`;
    $('scale').setAttribute(
      'aria-label',
      `Fear and greed index ${value} of 100: ${today.value_classification}`,
    );
    // The index is published once a day; the next one is a day after this one's timestamp.
    const next = Number(today.timestamp) + 86400 - Date.now() / 1000;
    $('next').textContent = Number.isFinite(next) ? until(next) : '';
    $('message').hidden = true;
  } catch (err) {
    $('message').textContent = err.status
      ? `${err.message} — the pane tries again soon.`
      : 'Could not reach alternative.me — the pane tries again soon.';
    $('message').hidden = false;
    dash.log('alternative.me call failed:', err.code ?? err);
  }
}

dash.refresh(3600, load);
