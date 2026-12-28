// The cheapest open petrol stations near a place in Germany for one fuel, from Tankerkönig's
// list.php (MTS-K prices, CC BY 4.0) with the user's own key. Refreshed every 15 minutes.
const API = 'https://creativecommons.tankerkoenig.de/json/list.php';
const FUELS = { E5: 'e5', E10: 'e10', Diesel: 'diesel' };
const $ = (id) => document.getElementById(id);

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function num(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** 1.749 → "1,74" with a raised "9" and " €", the way German price boards show it. */
function priceNode(p) {
  const span = document.createElement('span');
  const text = p.toFixed(3).replace('.', ',');
  const sup = document.createElement('sup');
  sup.textContent = text.slice(-1);
  span.append(text.slice(0, -1), sup, ' €');
  return span;
}

const title = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

async function load() {
  const lat = num(dash.props.latitude, 52.521, 47, 55.1);
  const lng = num(dash.props.longitude, 13.438, 5.8, 15.1);
  const rad = num(dash.props.radius, 5, 1, 25);
  const label = FUELS[String(dash.props.fuel)] ? String(dash.props.fuel) : 'E10';
  const type = FUELS[label];
  $('place').textContent = String(dash.props.place ?? '').trim() || 'Fuel prices';
  $('scope').textContent = `${label} · ${rad} km`;
  const url = `${API}?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&rad=${rad}&sort=price&type=${type}&apikey={{secrets.TANKERKOENIG_API_KEY}}`;
  try {
    const res = await dash.fetch(url, { cache: 600 });
    if (!res.ok) throw new Error(`Tankerkönig answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    if (json?.ok !== true) {
      const said = String(json?.message ?? '').slice(0, 140);
      throw new Error(`Tankerkönig says: ${said || 'the request failed'} — check the API key.`);
    }
    const stations = (Array.isArray(json.stations) ? json.stations : [])
      .map((s) => ({
        price: Number(s?.price ?? s?.[type]),
        name: String(s?.brand || s?.name || 'Station'),
        street: [title(s?.street), s?.houseNumber].filter(Boolean).join(' ').trim(),
        place: title(s?.place),
        dist: Number(s?.dist),
        open: s?.isOpen === true,
      }))
      .filter((s) => s.open && Number.isFinite(s.price) && s.price > 0)
      .sort((a, b) => a.price - b.price || a.dist - b.dist);
    say('');
    render(stations);
  } catch (err) {
    dash.log('fuel prices failed:', err?.code ?? String(err));
    say(
      err?.name === 'DashError'
        ? `Could not reach Tankerkönig (${err.code}).`
        : String(err?.message ?? 'Tankerkönig sent something unexpected.'),
    );
  }
}

function render(stations) {
  const [best, ...rest] = stations;
  if (!best) {
    $('price').replaceChildren('–');
    $('bestName').textContent = 'No open station with a price';
    $('bestWhere').textContent = 'Try a larger radius.';
    $('list').replaceChildren();
    return;
  }
  $('price').replaceChildren(priceNode(best.price));
  $('bestName').textContent = best.name;
  $('bestWhere').textContent = [best.street, Number.isFinite(best.dist) ? `${best.dist} km` : '']
    .filter(Boolean)
    .join(' · ');
  $('list').replaceChildren(
    ...rest.slice(0, 8).map((s) => {
      const li = document.createElement('li');
      const price = document.createElement('span');
      price.className = 'price';
      price.append(priceNode(s.price));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = [s.name, s.street].filter(Boolean).join(' · ');
      const dist = document.createElement('span');
      dist.className = 'dist';
      dist.textContent = Number.isFinite(s.dist) ? `${s.dist} km` : '';
      li.append(price, name, dist);
      return li;
    }),
  );
}

dash.refresh(900, load);
dash.onProps(load);
