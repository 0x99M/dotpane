// A power grid's carbon intensity now and over the last 24 hours, from Electricity Maps'
// carbon-intensity/history endpoint with the user's own token. Refreshed every 15 minutes.
const API = 'https://api.electricitymap.org/v3';
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function zone() {
  const z = String(dash.props.zone ?? '').trim();
  return /^[A-Za-z]{2}(-[A-Za-z0-9]{1,8}){0,3}$/.test(z) ? z.toUpperCase() : '';
}

async function load() {
  const z = zone();
  $('zone').textContent = z ? `Grid carbon · ${z}` : 'Grid carbon';
  if (!z) {
    say('Type an Electricity Maps zone in settings, such as DE or FR.');
    return;
  }
  try {
    const res = await dash.fetch(`${API}/carbon-intensity/history?zone=${encodeURIComponent(z)}`, {
      headers: { 'auth-token': '{{secrets.ELECTRICITY_MAPS_TOKEN}}' },
      cache: 900,
    });
    /** @type {any} */
    const json = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403)
      throw new Error(
        `Electricity Maps answered ${res.status} — check the token and that it covers ${z}.`,
      );
    if (!res.ok) {
      const said = String(json?.message ?? json?.error ?? '').slice(0, 140);
      throw new Error(`Electricity Maps answered ${res.status}${said ? `: ${said}` : '.'}`);
    }
    const hours = (Array.isArray(json?.history) ? json.history : [])
      .map((h) => ({
        t: Date.parse(String(h?.datetime ?? '')),
        g: h?.carbonIntensity === null ? NaN : Number(h?.carbonIntensity),
        estimated: Boolean(h?.isEstimated),
      }))
      .filter((h) => Number.isFinite(h.t) && Number.isFinite(h.g))
      .sort((a, b) => a.t - b.t);
    if (hours.length === 0) throw new Error(`Electricity Maps has no recent figures for ${z}.`);
    say('');
    render(hours);
  } catch (err) {
    dash.log('grid carbon failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach Electricity Maps (${err.code}).`
        : String(err?.message ?? 'Electricity Maps sent something unexpected.'),
    );
  }
}

function render(hours) {
  const last = hours[hours.length - 1];
  const values = hours.map((h) => h.g);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  $('value').textContent = String(Math.round(last.g));
  $('time').textContent = `${new Date(last.t).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}${last.estimated ? ' · estimated' : ''}`;
  const badge = $('badge');
  const ratio = high > low ? (last.g - low) / (high - low) : 0.5;
  badge.textContent =
    ratio <= 0.25
      ? 'Low for today'
      : ratio >= 0.75
        ? 'High for today'
        : last.g < avg
          ? 'Below average'
          : 'Above average';
  badge.className = ratio <= 0.25 ? 'badge low' : ratio >= 0.75 ? 'badge high' : 'badge';
  $('low').textContent = `${Math.round(low)}`;
  $('high').textContent = `${Math.round(high)}`;
  $('dot').style.left = `${Math.round(ratio * 100)}%`;
  const spark = $('spark');
  const t0 = hours[0].t;
  const t1 = last.t;
  const top = Math.max(high * 1.08, 1);
  const x = (t) => (t1 > t0 ? ((t - t0) / (t1 - t0)) * 236 + 2 : 120);
  const y = (g) => 58 - (g / top) * 54;
  const pts = hours.map((h) => `${x(h.t).toFixed(1)},${y(h.g).toFixed(1)}`).join(' ');
  spark.replaceChildren(
    svg('polygon', { class: 'area', points: `2,60 ${pts} 238,60` }),
    svg('polyline', { class: 'line', points: pts }),
  );
  spark.setAttribute(
    'aria-label',
    `Carbon intensity over the last 24 hours, from ${Math.round(low)} to ${Math.round(high)} grams per kWh`,
  );
}

dash.refresh(900, load);
dash.onProps(load);
