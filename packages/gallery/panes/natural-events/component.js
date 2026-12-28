// Lists the natural events NASA's EONET still tracks as open (wildfires, storms, ice, …),
// newest first, with the latest size and source. Keyless; asks every 30 minutes.
const list = document.getElementById('list');
const count = document.getElementById('count');
const status = document.getElementById('status');
const title = document.getElementById('title');

/** Settings label → EONET category id and a two-letter badge. */
const CATEGORIES = {
  Wildfires: ['wildfires', 'WF'],
  'Severe storms': ['severeStorms', 'ST'],
  Volcanoes: ['volcanoes', 'VO'],
  'Sea and lake ice': ['seaLakeIce', 'IC'],
  Floods: ['floods', 'FL'],
  Earthquakes: ['earthquakes', 'EQ'],
  Drought: ['drought', 'DR'],
  'Dust and haze': ['dustHaze', 'DH'],
  Landslides: ['landslides', 'LS'],
  Manmade: ['manmade', 'MM'],
  Snow: ['snow', 'SN'],
  'Temperature extremes': ['tempExtremes', 'TE'],
  'Water colour': ['waterColor', 'WC'],
};
const BADGE = Object.fromEntries(Object.values(CATEGORIES));

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

function size(value, unit) {
  const n = Number(value);
  if (value === null || !Number.isFinite(n) || typeof unit !== 'string' || unit === '') return '';
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} ${unit.replace('^2', '²')}`;
}

/** EONET events → plain rows, newest last-seen first. */
function events(json) {
  const raw = Array.isArray(json?.events) ? json.events : [];
  return raw
    .map((e) => {
      const geometry = Array.isArray(e?.geometry) ? e.geometry : [];
      const last = geometry[geometry.length - 1] ?? {};
      const cat = e?.categories?.[0] ?? {};
      return {
        id: String(e?.id ?? ''),
        title: String(e?.title ?? 'Unnamed event'),
        category: String(cat.id ?? ''),
        categoryTitle: String(cat.title ?? 'Event'),
        time: Date.parse(String(last.date ?? '')),
        size: size(last.magnitudeValue, last.magnitudeUnit),
        source: (Array.isArray(e?.sources) ? e.sources : [])
          .map((s) => String(s?.id ?? ''))
          .filter(Boolean)
          .join(', '),
      };
    })
    .filter((e) => e.id && Number.isFinite(e.time))
    .sort((a, b) => b.time - a.time);
}

async function load() {
  const label = String(dash.props.category ?? 'All');
  const cat = CATEGORIES[label];
  title.textContent = cat ? label : 'Natural events';
  const q = new URLSearchParams({ status: 'open', days: '60', limit: '100' });
  if (cat) q.set('category', cat[0]);
  try {
    const res = await dash.fetch(`https://eonet.gsfc.nasa.gov/api/v3/events?${q}`, {
      cache: 1800,
    });
    if (!res.ok) {
      status.textContent =
        res.status === 429
          ? 'EONET is busy right now. Trying again in 30 minutes.'
          : `EONET answered ${res.status}. Trying again in 30 minutes.`;
      return;
    }
    render(events(await res.json()));
  } catch (err) {
    dash.log('EONET call failed:', err?.code ?? err);
    status.textContent = 'Could not reach NASA EONET.';
  }
}

function render(rows) {
  count.textContent = `${rows.length} open`;
  status.textContent = rows.length === 0 ? 'No open events in the past 60 days.' : '';
  list.replaceChildren(
    ...rows.map((e) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="icon"></span><span class="name"></span><span class="size"></span><span class="meta"></span>';
      const [icon, name, sizeEl, meta] = li.children;
      icon.textContent = BADGE[e.category] ?? '··';
      icon.setAttribute('title', e.categoryTitle);
      icon.classList.toggle('fresh', Date.now() - e.time < 86400000);
      name.textContent = e.title;
      name.setAttribute('title', e.title);
      sizeEl.textContent = e.size;
      meta.textContent = [e.categoryTitle, `seen ${ago(e.time)}`, e.source]
        .filter(Boolean)
        .join(' · ');
      return li;
    }),
  );
}

dash.refresh(1800, load);
dash.onProps(() => void load());
