// Every 5 minutes asks Etherscan's gas oracle (with your key) for Ethereum mainnet gas prices:
// slow, standard and fast in gwei, the base fee, and how full the latest blocks were.
const URL_ORACLE =
  'https://api.etherscan.io/v2/api?chainid=1&module=gastracker&action=gasoracle&apikey={{secrets.ETHERSCAN_KEY}}';
const $ = (id) => /** @type {any} */ (document.getElementById(id));

/** Gwei with enough digits to tell sub-gwei prices apart. */
function gwei(v) {
  if (!Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  if (v >= 100) return Math.round(v).toLocaleString('en-US');
  if (v >= 10) return v.toFixed(1);
  if (v >= 1) return v.toFixed(2);
  return v.toPrecision(3);
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Etherscan API key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Etherscan took too long — trying again soon';
  return `Etherscan call failed (${code})`;
}

async function load() {
  try {
    const res = await dash.fetch(URL_ORACLE, { cache: 60 });
    if (!res.ok) return say(`Etherscan answered ${res.status} — trying again later`, true);
    /** @type {any} */
    const body = await res.json();
    const r = body?.result;
    if (body?.status !== '1' || typeof r !== 'object' || r === null) {
      const why = typeof r === 'string' ? r : String(body?.message ?? 'error');
      return say(`Etherscan: ${why.slice(0, 120)}`, true);
    }
    $('slow').textContent = gwei(Number(r.SafeGasPrice));
    $('standard').textContent = gwei(Number(r.ProposeGasPrice));
    $('fast').textContent = gwei(Number(r.FastGasPrice));
    const base = Number(r.suggestBaseFee);
    $('base').textContent = Number.isFinite(base) ? `Base fee ${gwei(base)} gwei` : '';
    const ratios = String(r.gasUsedRatio ?? '')
      .split(',')
      .map(Number)
      .filter((n) => Number.isFinite(n) && n >= 0);
    const full = ratios.length ? (ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100 : NaN;
    $('fill').style.width = `${Number.isFinite(full) ? Math.min(100, full) : 0}%`;
    $('full').textContent = Number.isFinite(full)
      ? `Last ${ratios.length} blocks ${Math.round(full)} % full${full > 50 ? ' · prices rising' : full < 50 ? ' · prices easing' : ''}`
      : '';
    const block = Number(r.LastBlock);
    $('block').textContent = Number.isFinite(block) ? `#${block.toLocaleString('en-US')}` : '';
    say(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  } catch (err) {
    say(err.code ? dashText(err.code) : 'Could not read Etherscan', true);
  }
}

dash.refresh(300, load);
