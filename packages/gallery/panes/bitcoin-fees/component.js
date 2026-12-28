// Asks mempool.space every 10 minutes for its recommended Bitcoin fee rates and the height
// of the newest block. Keyless; answers are cached for 5 minutes.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => document.getElementById(id);

/** Fee rates can be fractional now (0.12 sat/vB); keep two decimals below 10. */
function rate(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '–';
  return v >= 10 ? String(Math.round(v)) : String(Number(v.toFixed(2)));
}

function say(text) {
  $('message').textContent = text;
  $('message').hidden = false;
}

async function load() {
  try {
    const [feesRes, tipRes] = await Promise.all([
      dash.fetch('https://mempool.space/api/v1/fees/recommended', { cache: 300 }),
      dash.fetch('https://mempool.space/api/blocks/tip/height', { cache: 300 }),
    ]);
    if (!feesRes.ok) return say(`mempool.space answered ${feesRes.status}.`);
    /** @type {{ fastestFee: number, halfHourFee: number, hourFee: number, economyFee: number }} */
    const fees = await feesRes.json();
    for (const key of ['fastestFee', 'halfHourFee', 'hourFee', 'economyFee'])
      $(key).textContent = rate(fees[key]);
    const height = tipRes.ok ? Number((await tipRes.text()).trim()) : NaN;
    $('height').textContent = Number.isInteger(height)
      ? `Block ${height.toLocaleString('en-US')}`
      : '';
    $('message').hidden = true;
    $('updated').textContent =
      `Checked ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    say('Could not reach mempool.space — the pane tries again soon.');
    dash.log('mempool.space call failed:', err.code ?? err);
  }
}

dash.refresh(600, load);
