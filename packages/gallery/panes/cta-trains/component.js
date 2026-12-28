// Chicago 'L' arrivals at one station from CTA Train Tracker (your free key), one row per line
// and destination; asks every 2 minutes and counts the minutes down locally.
const rowsEl = document.getElementById('rows');
const note = document.getElementById('note');
const updated = document.getElementById('updated');
const title = document.getElementById('title');

const LINES = {
  Red: ['Red', '#c60c30', '#fff'],
  Blue: ['Blue', '#00a1de', '#fff'],
  Brn: ['Brown', '#62361b', '#fff'],
  G: ['Green', '#009b3a', '#fff'],
  Org: ['Orange', '#f9461c', '#fff'],
  P: ['Purple', '#522398', '#fff'],
  Pink: ['Pink', '#e27ea6', '#fff'],
  Y: ['Yellow', '#f9e300', '#1a1c1f'],
};
const FILTER = {
  Red: 'Red',
  Blue: 'Blue',
  Brown: 'Brn',
  Green: 'G',
  Orange: 'Org',
  Purple: 'P',
  Pink: 'Pink',
  Yellow: 'Y',
};

class Problem extends Error {}

let trains = [];
let fetchedAt = 0;
let timer = 0;

/** CTA times are Chicago wall-clock times without a zone; only their differences are used. */
function wall(s) {
  return Date.parse(`${String(s ?? '').slice(0, 19)}Z`);
}

async function load() {
  const mapid = String(dash.props.station ?? '').trim();
  if (!/^4\d{4}$/.test(mapid)) {
    note.textContent = 'Enter a CTA station ID (5 digits starting with 4, such as 40380).';
    return;
  }
  const q = new URLSearchParams({ mapid, max: '30', outputType: 'JSON' });
  const rt = FILTER[String(dash.props.line ?? '')];
  if (rt) q.set('rt', rt);
  try {
    const res = await dash.fetch(
      `https://lapi.transitchicago.com/api/1.0/ttarrivals.aspx?${q}&key={{secrets.CTA_TRAIN_KEY}}`,
      { cache: 60 },
    );
    if (!res.ok) throw new Problem(`CTA Train Tracker answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    const tt = json?.ctatt ?? {};
    const code = String(tt.errCd ?? '0');
    if (code === '101') throw new Problem('CTA refused the key — check it in settings.');
    if (code === '102') throw new Problem('The key has used up its calls for today.');
    if (code !== '0')
      throw new Problem(`CTA: ${String(tt.errNm ?? 'error')} — check the station ID.`);
    const now = Date.now();
    const base = wall(tt.tmst);
    const etas = Array.isArray(tt.eta) ? tt.eta : tt.eta ? [tt.eta] : [];
    trains = etas
      .map((e) => {
        const diff = wall(e?.arrT) - base;
        return {
          at: now + (Number.isFinite(diff) ? diff : 0),
          rt: String(e?.rt ?? ''),
          dest: String(e?.destNm ?? 'Train'),
          toward: String(e?.stpDe ?? ''),
          station: String(e?.staNm ?? ''),
          due: e?.isApp === '1',
          late: e?.isDly === '1',
          sched: e?.isSch === '1',
        };
      })
      .filter((t) => Number.isFinite(t.at));
    title.textContent = trains[0]?.station || `Station ${mapid}`;
    fetchedAt = now;
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('CTA call failed:', err?.code ?? err);
      note.textContent = 'Could not reach CTA Train Tracker.';
    }
  }
  render();
}

function render() {
  clearTimeout(timer);
  const groups = new Map();
  for (const t of trains.filter((x) => x.at > Date.now() - 45000).sort((a, b) => a.at - b.at)) {
    const key = `${t.rt}|${t.dest}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  rowsEl.replaceChildren(
    ...[...groups.values()].slice(0, 12).map((list) => {
      const first = list[0];
      const [name, bg, fg] = LINES[first.rt] ?? [first.rt || 'L', '#1a1c1f', '#fff'];
      const li = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = name;
      badge.style.background = bg;
      badge.style.color = fg;
      const where = document.createElement('span');
      where.className = 'where';
      const small = document.createElement('small');
      small.textContent = first.late
        ? 'Delayed'
        : first.sched
          ? 'Scheduled, not yet tracked'
          : first.toward;
      if (first.late) small.className = 'warn';
      where.append(first.dest, small);
      const times = document.createElement('span');
      times.className = 'times';
      list.slice(0, 3).forEach((t, i) => {
        const m = Math.floor((t.at - Date.now()) / 60000);
        const el = document.createElement(i === 0 ? 'b' : 'span');
        el.textContent = t.due || m <= 0 ? 'Due' : `${m} min`;
        if (i === 0 && (t.due || m <= 0)) el.className = 'now';
        if (i > 0) times.append(' · ');
        times.append(el);
      });
      li.append(badge, where, times);
      return li;
    }),
  );
  if (!groups.size && fetchedAt && !note.textContent)
    note.textContent = 'No trains predicted right now.';
  updated.textContent = fetchedAt
    ? `Live · ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : '';
  timer = setTimeout(render, 15000);
}

dash.refresh(120, load);
dash.onProps(load);
