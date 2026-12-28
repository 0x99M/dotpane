// Lists recent earthquakes from the public USGS feeds every 10 minutes, newest first, with the
// magnitude, place, how long ago, depth and a tsunami flag.
const FEEDS = { Significant: 'significant', '4.5+': '4.5', '2.5+': '2.5' };
const list = document.getElementById('list');
const count = document.getElementById('count');
const status = document.getElementById('status');

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function say(text) {
  status.textContent = text;
  status.hidden = text === '';
}

/** Keeps only features with the fields the list needs, as numbers and strings. */
function quakes(data) {
  const features = Array.isArray(data?.features) ? data.features : [];
  return features
    .map((f) => ({
      mag: Number(f?.properties?.mag),
      place: String(f?.properties?.place ?? f?.properties?.title ?? 'Unknown place'),
      time: Number(f?.properties?.time),
      tsunami: f?.properties?.tsunami === 1,
      depth: Number(f?.geometry?.coordinates?.[2]),
    }))
    .filter((q) => Number.isFinite(q.mag) && Number.isFinite(q.time))
    .sort((a, b) => b.time - a.time);
}

function row(q) {
  const li = document.createElement('li');
  li.innerHTML = '<span class="mag"></span><span class="place"></span><span class="meta"></span>';
  const [mag, place, meta] = /** @type {HTMLElement[]} */ ([...li.children]);
  mag.textContent = q.mag.toFixed(1);
  mag.classList.toggle('major', q.mag >= 6);
  mag.classList.toggle('strong', q.mag >= 4.5 && q.mag < 6);
  mag.title = `Magnitude ${q.mag.toFixed(1)}`;
  place.textContent = q.place;
  meta.textContent = Number.isFinite(q.depth)
    ? `${ago(q.time)} · ${Math.round(q.depth)} km deep`
    : ago(q.time);
  if (q.tsunami) {
    const flag = document.createElement('span');
    flag.className = 'tsunami';
    flag.textContent = 'Tsunami';
    meta.append(flag);
  }
  return li;
}

async function load() {
  const magnitude = String(dash.props.magnitude ?? '4.5+');
  const day = dash.props.period === 'Past day';
  const feed = FEEDS[magnitude] ?? '4.5';
  document.getElementById('title').textContent =
    `${feed === 'significant' ? 'Significant' : `M${feed}+`} · past ${day ? 'day' : 'week'}`;
  try {
    const res = await dash.fetch(
      `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${feed}_${day ? 'day' : 'week'}.geojson`,
      { cache: 300 },
    );
    if (!res.ok) return say(`USGS answered ${res.status}. Trying again in 10 minutes.`);
    const all = quakes(await res.json());
    count.textContent = `${all.length} ${all.length === 1 ? 'quake' : 'quakes'}`;
    list.replaceChildren(...all.slice(0, 100).map(row));
    say(all.length === 0 ? 'No earthquakes in this range.' : '');
  } catch (err) {
    dash.log('USGS call failed:', err?.code ?? err);
    say(
      err?.code === 'RATE_LIMITED' ? 'Too many calls, waiting a moment.' : 'Could not reach USGS.',
    );
  }
}

dash.refresh(600, load);
dash.onProps(load);
