// Bikes, e-bikes and free docks at bike-share stations from the system's open GBFS feed (no
// key): stations whose name contains your text; asks every 10 minutes.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const LYFT = (code) => `https://gbfs.lyft.com/gbfs/2.3/${code}/en`;
const SYSTEMS = {
  'Citi Bike (New York)': LYFT('bkn'),
  'Bay Wheels (San Francisco)': LYFT('bay'),
  'Divvy (Chicago)': LYFT('chi'),
  'Bluebikes (Boston)': LYFT('bos'),
  'Biketown (Portland)': LYFT('pdx'),
  "Vélib' Métropole (Paris)":
    'https://velib-metropole-opendata.smovengo.cloud/opendata/Velib_Metropole',
};

let info = null;
let infoFor = '';
let infoAt = 0;
let matches = [];
let fetchedAt = 0;

function system() {
  const name = String(dash.props.system ?? '');
  return SYSTEMS[name] ? name : 'Citi Bike (New York)';
}

async function feed(base, name, cache) {
  const res = await dash.fetch(`${base}/${name}.json`, { cache });
  if (!res.ok) throw new Error(`${name} answered ${res.status}`);
  /** @type {any} */
  const json = await res.json();
  return Array.isArray(json?.data?.stations) ? json.data.stations : [];
}

function ebikes(st) {
  if (Number.isFinite(st?.num_ebikes_available)) return st.num_ebikes_available;
  let n = 0;
  for (const t of Array.isArray(st?.num_bikes_available_types) ? st.num_bikes_available_types : [])
    n += Number(t?.ebike) || 0;
  return n;
}

async function load() {
  const sys = system();
  const base = SYSTEMS[sys];
  const wanted = String(dash.props.station ?? '')
    .trim()
    .toLowerCase();
  title.textContent = sys.replace(/ \(.*\)$/, '');
  if (!wanted) {
    note.textContent = 'Enter part of a station name in settings.';
    return;
  }
  try {
    if (!info || infoFor !== sys || Date.now() - infoAt > 6 * 3600000) {
      info = await feed(base, 'station_information', 3600);
      infoFor = sys;
      infoAt = Date.now();
    }
    const picked = info
      .filter((s) =>
        String(s?.name ?? '')
          .toLowerCase()
          .includes(wanted),
      )
      .slice(0, 4);
    if (!picked.length) {
      matches = [];
      note.textContent = `No ${sys.replace(/ \(.*\)$/, '')} station name contains “${dash.props.station}”.`;
      return render();
    }
    const status = new Map(
      (await feed(base, 'station_status', 300)).map((s) => [String(s?.station_id), s]),
    );
    matches = picked.map((s) => {
      const st = status.get(String(s.station_id)) ?? {};
      const bikes = Number(st.num_bikes_available) || 0;
      const e = Math.min(bikes, ebikes(st));
      return {
        name: String(s.name),
        classic: bikes - e,
        ebikes: e,
        docks: Number(st.num_docks_available) || 0,
        capacity: Number(s.capacity) || 0,
        open: st.is_installed !== 0 && st.is_renting !== 0,
        reported: Number(st.last_reported) * 1000,
      };
    });
    fetchedAt = Date.now();
    note.textContent = '';
  } catch (err) {
    dash.log('GBFS call failed:', err?.code ?? err);
    note.textContent = 'Could not reach the bike-share feed.';
  }
  render();
}

function render() {
  rowsEl.replaceChildren(
    ...matches.map((m) => {
      const li = document.createElement('li');
      li.className = 'station';
      const head = document.createElement('div');
      head.className = 'head';
      const name = document.createElement('b');
      name.textContent = m.name;
      const state = document.createElement('small');
      state.textContent = m.open ? '' : 'Closed';
      head.append(name, state);
      const counts = document.createElement('div');
      counts.className = 'counts';
      for (const [n, label] of [
        [m.classic, 'bikes'],
        [m.ebikes, 'e-bikes'],
        [m.docks, 'docks'],
      ]) {
        const box = document.createElement('span');
        const num = document.createElement('strong');
        num.textContent = String(n);
        if (n === 0) box.className = 'zero';
        box.append(num, ` ${n === 1 ? label.slice(0, -1) : label}`);
        counts.append(box);
      }
      const total = Math.max(1, m.classic + m.ebikes + m.docks);
      const bar = document.createElement('div');
      bar.className = 'fill';
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', `${m.classic + m.ebikes} bikes and ${m.docks} free docks`);
      for (const [n, cls] of [
        [m.classic, 'classic'],
        [m.ebikes, 'electric'],
      ]) {
        const seg = document.createElement('i');
        seg.className = cls;
        seg.style.width = `${(n / total) * 100}%`;
        bar.append(seg);
      }
      li.append(head, counts, bar);
      return li;
    }),
  );
  updated.textContent = fetchedAt
    ? `Updated ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';
}

dash.refresh(600, load);
dash.onProps(load);
